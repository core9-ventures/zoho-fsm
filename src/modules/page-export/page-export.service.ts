import "server-only";
import { dbFor, type CurrentUser } from "@/lib/auth";
import { dbFor as dsDb, type CurrentUser as DsUser } from "@/lib/ds/auth";
import { systemDb } from "@/lib/ds/db";
import { canManageUsers, fieldHidden } from "@/lib/ds/permissions";
import { ROLE_LABEL as DS_ROLE_LABEL } from "@/lib/ds/roles";
import { ForbiddenError } from "@/lib/errors";
import { EXPORT_MAX_ROWS, type SheetSpec } from "@/lib/excel";
import { ROLE_LABEL } from "@/lib/roles";
import { formatIn } from "@/lib/tz";
import { checklistsService } from "@/modules/checklists";
import { companiesService } from "@/modules/companies";
import { toActivity } from "@/modules/ds/audit";
import { dashboardContext, loadFleet, type Fleet } from "@/modules/ds/fleet";
import { INSTALL_TYPES, SERVICE_TYPES, type DerivedRecord, type DerivedVehicle } from "@/modules/ds/fleet/derive";
import { zohoTickets } from "@/modules/ds/integrations/zoho-tickets";
import { picturesService } from "@/modules/ds/pictures/pictures.service";
import { usersService } from "@/modules/ds/users";
import type { Place } from "@/lib/geo";
import { fieldService, jobStops } from "@/modules/field";
import { ND_STATUS_LABEL, ndFixedService, ndIdleService, ndService, siteName } from "@/modules/nd";
import type { Dash } from "@/modules/overview";
import { reportsService } from "@/modules/reports";
import { rolesService } from "@/modules/roles";
import { schedulingService } from "@/modules/scheduling";
import {
  CASE_STAGE_LABEL, dayText, KIND_KEYS, KINDS, OUTCOME_LABEL, periodOf, SAFETY_TYPES, SEVERITY, SIGNAL_KEYS, SIGNALS, towerService, towerView, trendsService,
} from "@/modules/tower";

/**
 * The Excel file of a page: one sheet per list on it, with every row and not only the page on screen. The rows come from
 * the same services as the page, so the client and fleets picked at the top, the person's own transporters and the
 * fields hidden from them count here too.
 */
type Cell = string | number | null;
/** `text`: 1-based columns kept as text (plates, serials, phone numbers). */
const sheet = (name: string, headers: string[], rows: Cell[][], text: number[] = []): SheetSpec => ({
  name,
  headers,
  rows,
  textColumns: text,
});

const TZ = "Asia/Karachi";
const time = (d: Date | string | null | undefined, tz = TZ) => (d ? formatIn(new Date(d), tz, "yyyy-MM-dd HH:mm") : "");
const day = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : "");
const yes = (b: boolean) => (b ? "Yes" : "No");
const DUE: Record<string, string> = { g: "Serviced", a: "To do", r: "Missed last quarter", "": "" };

export type ExportContext = { user: CurrentUser; ds: DsUser | null };

/** The lists of the DriveSense pages, without the columns this person may not see. */
class DsLists {
  readonly hide: { tech: boolean; device: boolean; notes: boolean; tamper: boolean };
  constructor(
    readonly user: DsUser,
    readonly fleet: Fleet,
  ) {
    const h = (f: "tech" | "device" | "notes" | "tamper") => fieldHidden(user, f);
    this.hide = { tech: h("tech"), device: h("device"), notes: h("notes"), tamper: h("tamper") };
  }

  plate = (vid: string | null | undefined) => (vid ? (this.fleet.vmap[vid]?.plate ?? "") : "");

  /** Columns as [header, value]; the client's name leads while looking at all clients. */
  private table<T>(name: string, rows: T[], client: (row: T) => string, columns: ([string, (row: T) => Cell] | false)[]) {
    const cols = columns.filter((c): c is [string, (row: T) => Cell] => !!c);
    if (this.fleet.many) cols.unshift(["Client", client]);
    const text = cols.flatMap(([h], i) => (/vehicle|device|serial|imei|sim/i.test(h) ? [i + 1] : []));
    return sheet(name, cols.map(([h]) => h), rows.map((r) => cols.map(([, get]) => get(r))), text);
  }

  vehicles(name: string, rows: DerivedVehicle[]) {
    return this.table(name, rows, (v) => v.client ?? "", [
      ["Vehicle", (v) => v.plate],
      ["Fleet", (v) => v.fleet ?? ""],
      ["Transporter", (v) => v.transporter ?? ""],
      ["Region", (v) => v.region],
      ["City", (v) => v.city ?? ""],
      ["Hardware profile", (v) => v.profile],
      ["Fleet status", (v) => v.fleetStatus],
      !this.hide.device && ["Installed device", (v) => v.devices.map((d) => d.serial).join(", ")],
      ["Installed on", (v) => v.installDate],
      ["Last service", (v) => v.lastService],
      ["Next due", (v) => v.nextDue],
      ["This quarter", (v) => DUE[v.rag] ?? ""],
      ["Back camera coiling", (v) => (v.hw?.["Third Camera"] ? (v.backRedo === "Yes" ? "Done" : "Pending") : "No back camera")],
    ]);
  }

  records(name: string, rows: DerivedRecord[]) {
    const v = (r: DerivedRecord) => (r.vid ? this.fleet.vmap[r.vid] : undefined);
    return this.table(name, rows, (r) => this.fleet.nameOf(this.fleet.recordExtra.get(r.id)?.customerId), [
      ["Record", (r) => r.id],
      ["Date", (r) => r.date ?? ""],
      ["Vehicle", (r) => r.plate ?? ""],
      ["Transporter", (r) => v(r)?.transporter ?? ""],
      ["Activity", (r) => r.type],
      ["Counted as", (r) => (r.svcRole === "Redo" ? "Extra visit" : (r.svcRole ?? ""))],
      ["Status", (r) => r.status ?? ""],
      !this.hide.device && ["Device", (r) => r.device ?? ""],
      !this.hide.device && ["New device", (r) => r.newDevice ?? ""],
      !this.hide.tech && ["Technician", (r) => r.techName ?? ""],
      !this.hide.tamper && ["Tampering", (r) => r.tampering.join(", ")],
      !this.hide.notes && ["Notes", (r) => String(r.notes ?? "")],
    ]);
  }

  cases(rows = this.fleet.fCases) {
    if (this.hide.tamper) return [];
    return [
      this.table("Tampering cases", rows, (c) => (c.vid && this.fleet.vmap[c.vid]?.client) || "", [
        ["Date", (c) => c.date],
        ["Vehicle", (c) => c.plate ?? ""],
        ["Transporter", (c) => (c.vid && this.fleet.vmap[c.vid]?.transporter) || ""],
        ["Parts tampered", (c) => c.tampering.join(", ")],
        ["How it was found", (c) => c.src],
        ["Matching visit", (c) => (c.rec ? `${c.rec.type} ${c.rec.date ?? ""}` : "")],
        ["Status", (c) => c.status],
        ["Follow-ups", (c) => c.followups.length],
      ]),
    ];
  }

  devices(name: string, rows = this.fleet.fDevices) {
    const s = (v: unknown) => (v == null ? "" : String(v));
    return this.table(name, rows, (d) => this.fleet.deviceClient.get(d.serial) ?? "", [
      ["Serial number", (d) => d.serial],
      ["Type", (d) => s(d.type)],
      ["Model", (d) => s(d.model)],
      ["Where is it", (d) => s(d.stage)],
      ["Vehicle", (d) => this.plate(d.vid)],
      ["Installed on", (d) => s(d.installedOn)],
      ["Location", (d) => s(d.location)],
      ["Ownership", (d) => s(d.ownership) || "Not recorded"],
      ["IMEI", (d) => s(d.imei)],
      ["SIM", (d) => s(d.sim)],
      !this.hide.notes && ["Notes", (d) => s(d.notes)],
    ]);
  }

  /** Tickets of the vehicles this person may see; one without a plate only for people who see every transporter. */
  async tickets(name: string, category: "Service" | "Installation" | "Repair") {
    const { rows } = await zohoTickets(dsDb(this.user), category, EXPORT_MAX_ROWS);
    const plates = new Set(this.fleet.fVehicles.map((v) => v.plate));
    const all = !this.fleet.scope.length && !this.user.viewFleets.length;
    return sheet(
      name,
      ["Ticket", "Vehicle", "Date", "Status", "Closed on"],
      rows.filter((t) => all || plates.has(t.plate)).map((t) => [t.code, t.plate, t.date, t.status, t.closed]),
      [2],
    );
  }

  async moves() {
    const moves = await dsDb(this.user).deviceMove.findMany({ orderBy: { at: "desc" }, take: EXPORT_MAX_ROWS });
    const tz = this.user.client.timeZone;
    return this.table("Transaction log", moves.filter((m) => this.fleet.vOk(m.vid)), (m) => this.fleet.nameOf(m.customerId), [
      ["When", (m) => time(m.at, tz)],
      ["Device", (m) => m.serial],
      ["From", (m) => m.from ?? ""],
      ["To", (m) => m.to ?? ""],
      ["Vehicle", (m) => this.plate(m.vid)],
      ["Vendor", (m) => m.vendor ?? ""],
      ["Location", (m) => m.location ?? ""],
      ["By", (m) => m.byName ?? ""],
      ["Reason", (m) => m.reason ?? ""],
      ["Record", (m) => m.recordCode ?? ""],
    ]);
  }
}

type Build = (c: ExportContext & { lists: () => Promise<DsLists> }) => Promise<SheetSpec[]>;

const installations: Build = async ({ lists }) => {
  const l = await lists();
  const { fRecords, fVehicles } = l.fleet;
  return [
    l.records("Installation records", fRecords.filter((r) => INSTALL_TYPES.includes(r.type))),
    l.vehicles("Waiting for a device", fVehicles.filter((v) => v.fleetStatus === "Pending Installation")),
    await l.tickets("Installation tickets", "Installation"),
  ];
};

const BUILD: Record<string, Build> = {
  "/dashboard": async ({ user }) => {
    const k = await reportsService.kpis(dbFor(user), user);
    const money: Cell[][] = k.money
      ? [
          [`Revenue this month (${k.currency})`, k.money.revenueThisMonth],
          [`Revenue last month (${k.currency})`, k.money.revenueLastMonth],
          [`Invoiced this month (${k.currency})`, k.money.invoicedThisMonth],
          [`Outstanding (${k.currency})`, k.money.outstanding],
          [`Overdue invoices (${k.currency})`, k.money.overdue],
        ]
      : [];
    return [
      sheet("Dashboard", ["Number", "Value"], [
        ["Visits today", k.visitsToday],
        ["Visits done today", k.visitsDoneToday],
        ["Open work orders", k.openWorkOrders],
        ["Overdue work orders", k.overdueWorkOrders],
        ["Waiting for QA", k.awaitingQa],
        ...money,
      ]),
      sheet("Completed per day", ["Day", "Work orders completed"], k.completedPerDay.map((d) => [d.day, d.count])),
      sheet("Work orders by status", ["Status", "Work orders"], k.byStatus.map((g) => [g.status.replaceAll("_", " ").toLowerCase(), g.count])),
      sheet("Technician time", ["Technician", "Time used, last 30 days (%)"], k.utilisation.technicians.map((t) => [t.name, t.percent])),
    ];
  },
  "/ds/dashboard": async ({ lists }) => {
    const l = await lists();
    const k = dashboardContext(l.fleet);
    return [
      sheet("Dashboard", ["Number", "Value"], [
        ["Total fleet", k.totalFleet],
        ["Active fleet", k.active],
        ["Vehicles missing from the device list", k.outside],
        ["Vehicles waiting for a device", k.pending],
        ["Installed devices", k.installedDevices],
        ["Devices in inventory", k.stock],
        ["Devices under repair", k.underRepair],
        ["Devices awaiting repair", k.awaitingRepair],
        ["New installations this month", k.installsThisMonth],
        ["Due this quarter", k.requiringService],
        ["Serviced this quarter", k.servicedQ],
        ["Not yet serviced", k.notYetServiced],
        ["Extra visits this quarter", k.redoThisQuarter],
        ...(l.hide.tamper ? [] : [["Tampering cases", k.tamper.total], ["Open tampering cases", k.tamper.open]]),
      ]),
      sheet("Vehicles by fleet", ["Fleet", "Vehicles"], k.byFleet),
      l.vehicles("Vehicles", l.fleet.fVehicles),
    ];
  },
  "/dispatch": async ({ user }) => {
    const b = await schedulingService.board(dbFor(user), user);
    return [
      sheet(
        `Visits ${b.date}`,
        ["Technician", "Work order", "Title", "Customer", "Site", "Priority", "Status", "Start", "Minutes"],
        b.technicians.flatMap((t) =>
          t.appointments.map((a) => [t.name, a.number, a.title, a.customerName, a.siteLabel, a.priority, a.status, time(a.start, b.timeZone), a.durationMin]),
        ),
      ),
      sheet(
        "Not scheduled",
        ["Work order", "Title", "Customer", "Site", "Priority", "Due date", "Overdue"],
        b.unscheduled.map((j) => [j.number, j.title, j.customerName, j.siteLabel, j.priority, j.dueDate?.slice(0, 10) ?? "", yes(j.overdue)]),
      ),
    ];
  },
  "/live-map": async ({ user }) => [
    sheet(
      "Technicians",
      ["Technician", "Last location at", "Latitude", "Longitude", "Accuracy (metres)", "Work order", "Title", "Customer", "Status"],
      (await fieldService.live(dbFor(user), user)).map((t) => [
        t.name,
        time(t.location?.recordedAt),
        t.location?.latitude ?? null,
        t.location?.longitude ?? null,
        t.location?.accuracy ?? null,
        t.job?.number ?? "",
        t.job?.title ?? "",
        t.job?.customerName ?? "",
        t.job?.status ?? "",
      ]),
    ),
  ],
  "/live-map/jobs": async ({ user }) => {
    const now = new Date();
    const place = (p: Place | null) => [time(p?.at), p?.lat ?? null, p?.lng ?? null, p?.accuracy ?? null];
    return [
      sheet(
        "Last 30 days",
        ["Technician", "Work", "Customer", "Started", "Start latitude", "Start longitude", "Start accuracy (metres)", "Ended", "End latitude", "End longitude", "End accuracy (metres)"],
        (await jobStops(dbFor(user), user, new Date(now.getTime() - 30 * 86_400_000), now)).map((s) => [
          s.technician,
          s.what,
          s.customer,
          ...place(s.start),
          ...place(s.end),
        ]),
      ),
    ];
  },
  "/ds/field": async ({ lists }) => {
    const l = await lists();
    return [
      l.vehicles("Still to service", l.fleet.fVehicles.filter((v) => v.dueQ && !v.servicedQ)),
      l.records("My visits", l.fleet.fRecords.filter((r) => l.fleet.recordExtra.get(r.id)?.createdById === l.user.id)),
      ...l.cases(l.fleet.fCases.filter((c) => c.status !== "Closed")),
    ];
  },
  "/ds/fleet": async ({ lists }) => {
    const l = await lists();
    return [l.vehicles("Vehicles", l.fleet.fVehicles), l.vehicles("Removed vehicles", l.fleet.fRemoved)];
  },
  "/ds/service": async ({ lists }) => {
    const l = await lists();
    return [
      l.vehicles("Quarterly cycle", l.fleet.fVehicles.filter((v) => v.dueQ)),
      l.records("Service visits", l.fleet.fRecords.filter((r) => SERVICE_TYPES.includes(r.type))),
      ...l.cases(),
      await l.tickets("Pending requests", "Service"),
    ];
  },
  "/ds/installation": installations,
  "/installations/drivesense": installations,
  "/ds/pictures": async ({ lists }) => {
    const l = await lists();
    const state = { ok: "Available", missing: "File missing", unreadable: "Cannot be read" };
    return [
      sheet(
        "Photos",
        ["Vehicle", "Transporter", "Visit", "Activity", "Date", "Category", "File", "State", "From the old portal"],
        (await picturesService.all(l.user, l.fleet)).map((p) => [
          p.visit.plate,
          p.visit.transporter,
          p.visit.code,
          p.visit.type,
          p.visit.date,
          p.category ?? "No category",
          p.fileName,
          state[p.state],
          yes(p.old),
        ]),
        [1],
      ),
    ];
  },
  /** Always the last 6 months: the first sheet is named after the period. */
  "/tower/trends": async ({ user }) => {
    const db = dbFor(user);
    const { filter } = await towerView(db, user);
    const { from, to } = periodOf("6m", "", "");
    const v = await trendsService.view(db, user, filter, { from, to });
    const word = v.by === "fleet" ? "Fleet" : "Transporter";
    const one = (n: number) => Math.round(n * 10) / 10;
    const kinds = [...KIND_KEYS, ...SIGNAL_KEYS];
    const names = [...KIND_KEYS.map((k) => KINDS[k].label), ...SIGNAL_KEYS.map((k) => SIGNALS[k].label)];
    const priority = new Map(v.priority.map((x) => [x.id, x.priority]));
    const review = new Map(v.repeat.map((x) => [x.id, x.review]));
    const byScore = <T extends { score: number }>(list: T[]) => [...list].sort((a, b) => b.score - a.score);
    return [
      sheet(
        `${dayText(from)} to ${dayText(to)}`,
        ["Vehicle", "Fleet", "Transporter", "Score", "Level", "Trend", "Priority", "Repeat offender", "Days in service", "Violations", "Per month", "Golden rules", ...names, "Tamper score"],
        byScore(v.t.vehicles).map((x) => [
          x.plate, v.about.get(x.id)?.fleet ?? "", v.about.get(x.id)?.transporter ?? "", Math.round(x.score), x.band, x.trend ?? "", priority.get(x.id) ?? "", review.get(x.id) ?? "",
          x.days, x.n, one(x.rate), x.golden, ...kinds.map((k) => x.counts[k] ?? 0), Math.round(x.tamperScore),
        ]),
        [1],
      ),
      sheet(
        `${word}s`,
        [word, "Score", "Level", "Trend", "Vehicles", "Compliant vehicles", "Violations", "Per vehicle a month"],
        byScore(v.t.groups).map((g) => [g.name, Math.round(g.score), g.band, g.trend ?? "", g.vehicles, g.compliant, g.n, one(g.rate)]),
      ),
      sheet(
        "Months",
        ["Month", "Violations", "Per vehicle a month", ...names],
        v.t.months.filter((m) => m.days > 0).map((m) => [m.label, m.n, one(m.rate), ...kinds.map((k) => m.perKind[k] ?? 0)]),
      ),
    ];
  },
  "/tower/safety": async ({ user }) => {
    const db = dbFor(user);
    const { filter } = await towerView(db, user);
    const [vehicles, points, alerts, cases] = await Promise.all([
      towerService.health(db, user, filter),
      towerService.points(db),
      towerService.alerts(db, user, { ...filter, take: EXPORT_MAX_ROWS }),
      towerService.cases(db, user, filter),
    ]);
    const more = alerts.total > alerts.rows.length;
    return [
      sheet(
        "Risk by vehicle",
        ["Vehicle", "Client", "Fleet", "Transporter", "Points, last 30 days", "Alerts", "High alerts"],
        vehicles
          .flatMap((v) => {
            const p = points.get(v.id);
            return p ? [{ v, p }] : [];
          })
          .sort((a, b) => b.p.points - a.p.points)
          .map(({ v, p }) => [v.plate, v.customer.name, v.fleet, v.transporter, p.points, p.alerts, p.high]),
        [1],
      ),
      sheet(
        more ? `Newest ${alerts.rows.length} alerts` : "Alerts",
        ["Time", "Vehicle", "Client", "Transporter", "Alert", "Level", "Location", "Review", "Reviewed by"],
        alerts.rows.map((a) => [
          time(a.at),
          a.vehicle.plate,
          a.vehicle.customer.name,
          a.vehicle.transporter,
          SAFETY_TYPES[a.type]?.label ?? a.type,
          SAFETY_TYPES[a.type] ? SEVERITY[SAFETY_TYPES[a.type].severity].label : "",
          a.location,
          { NEW: "Not reviewed", VALID: "Valid", FALSE: "False alert" }[a.status] ?? a.status,
          a.reviewedByName,
        ]),
        [2],
      ),
      sheet(
        "Follow-ups",
        ["Vehicle", "Client", "Transporter", "Step", "Outcome", "Note", "By", "Opened", "Closed"],
        cases.map((c) => [
          c.vehicle.plate,
          c.vehicle.customer.name,
          c.vehicle.transporter,
          CASE_STAGE_LABEL[c.stage] ?? c.stage,
          c.outcome ? (OUTCOME_LABEL[c.outcome] ?? c.outcome) : "",
          c.note,
          c.byName,
          time(c.openedAt),
          time(c.closedAt),
        ]),
        [1],
      ),
    ];
  },
  "/ds/devices": async ({ lists }) => {
    const l = await lists();
    return [l.devices("Devices")];
  },
  "/ds/inventory": async ({ lists }) => {
    const l = await lists();
    return [l.devices("Stock"), await l.moves(), await l.tickets("Repair tickets", "Repair")];
  },
  "/nd/tamper": async ({ user }) => {
    const db = dbFor(user);
    const [watch, silent] = await Promise.all([ndService.tamperWatch(db, user), ndService.silentWatch(db, user)]);
    const problem = (e: string | null): Cell[][] => (e ? [[`Could not be read: ${e}`]] : []);
    const quiet = [...silent.silent.map((t) => ({ t, on: "Yes" })), ...silent.offline.map((t) => ({ t, on: "No" }))];
    return [
      sheet(
        "Trips in progress",
        ["Vehicle", "Plant", "Transporter", "Device", "PO", "Started", "Tamper warnings"],
        [...watch.trips.map((t) => [t.vehicleNo, siteName(t.site), t.transporter, t.deviceId, t.poNo, t.startedAt, t.alerts.length]), ...problem(watch.error)],
        [1, 4, 5],
      ),
      sheet(
        "Tamper warnings",
        ["Vehicle", "Plant", "Transporter", "Warning", "Time", "Marked as tampering", "Location"],
        watch.trips.flatMap((t) => t.alerts.map((a) => [t.vehicleNo, siteName(t.site), t.transporter, a.name, a.at, yes(a.markedTampered), a.location])),
        [1],
      ),
      sheet(
        `No alert for ${silent.hours} hours`,
        ["Vehicle", "Plant", "Transporter", "Device", "PO", "Started", "Hours on the road", "Last alert", "Last position", "Online"],
        [
          ...quiet.map(({ t, on }) => [t.vehicleNo, siteName(t.site), t.transporter, t.deviceId, t.poNo, t.startedAt, Math.round(t.hoursRunning), t.lastAlertAt, time(t.lastPositionAt), on]),
          ...problem(silent.error),
        ],
        [1, 4, 5],
      ),
    ];
  },
  "/nd/entries": async ({ user }) => {
    const { items } = await ndService.listEntries(dbFor(user), user, { page: 1, pageSize: EXPORT_MAX_ROWS });
    return [
      sheet(
        "Inspections",
        ["Entered", "Vehicle", "Plant", "Transporter", "Device", "Result", "Checks that failed", "Answer", "Tries", "Tested", "Note"],
        items.map((e) => [
          time(e.createdAt),
          e.vehicleNo,
          e.siteName,
          e.transporter,
          e.deviceId,
          ND_STATUS_LABEL[e.testStatus],
          e.checks.filter((k) => k.status === "FAIL").map((k) => k.label).join(", "),
          e.result,
          e.attempts,
          time(e.testedAt),
          e.note,
        ]),
        [2, 5],
      ),
    ];
  },
  "/nd/redo": async ({ user }) => {
    const { devices, tasks, closed, rule } = await ndFixedService.overview(dbFor(user));
    const idle = await ndIdleService.overview(dbFor(user));
    const state: Record<string, string> = {
      OK: "Working",
      REDO: `To redo (offline more than ${rule.redoDays} days)`,
      REMOVAL: `To remove (offline more than ${rule.removalDays} days)`,
      NOT_FOUND: "Not found",
      WAITING: "Not read yet",
    };
    const step: Record<string, string> = { OPEN: "To do", STARTED: "Started", FIXED: "Fixed, waiting to see it online", CLOSED: "Closed" };
    const why: Record<string, string> = { BACK_ONLINE: "Back online", REMOVED: "Removed", TO_REMOVAL: "Sent to removal", TAKEN_OFF: "Taken off the list", BACK_ON_TRIPS: "On trips again" };
    const task = (t: (typeof tasks)[number]): Cell[] => [
      t.kind === "REMOVAL" ? "Removal" : "Redo",
      t.device.vehicleNo,
      t.device.deviceId,
      siteName(t.device.site ?? ""),
      t.device.transporter,
      step[t.status] ?? t.status,
      t.offlineDays,
      t.note,
      t.byName ?? "Bot",
      time(t.openedAt),
    ];
    const head = ["Work", "Vehicle", "Device", "Plant", "Transporter", "Step", "Days offline when opened", "Note", "Last changed by", "Opened"];
    return [
      sheet(
        "Installed, no trips",
        ["Vehicle", "Device", "Fleet", "Installed on", "Days since installed", "Days without a trip", "Last trip", "Last online"],
        idle.waiting.map((d) => [d.vehicleNo, d.deviceId, d.fleet, day(d.installedOn), d.installed, `${d.atLeast ? "More than " : ""}${d.idle}`, time(d.lastTripAt), time(d.lastSeenAt)]),
        [1, 2],
      ),
      sheet(
        "Permanent devices",
        ["Vehicle", "Device", "Plant", "Transporter", "Installed on", "State", "Days offline", "Last online", "Last read"],
        devices.map((d) => [
          d.vehicleNo,
          d.deviceId,
          siteName(d.site ?? ""),
          d.transporter,
          day(d.installedOn),
          state[d.stage] ?? d.stage,
          d.lastSeenAt || d.installedOn ? d.days : null,
          time(d.lastSeenAt),
          time(d.checkedAt),
        ]),
        [1, 2],
      ),
      sheet("Open work", head, tasks.map(task), [2, 3]),
      sheet("Closed work", [...head, "Closed", "Why"], closed.map((t) => [...task(t), time(t.closedAt), why[t.closeReason ?? ""] ?? t.closeReason]), [2, 3]),
    ];
  },
  // Messages stay in the chat; the file holds the counters and charts only (the summary sheet).
  "/nd/chat": async () => [],
  "/nd/sites": async ({ user }) => {
    const { sites, tracked } = await ndService.siteChoices(dbFor(user));
    return [
      sheet("Plants", ["Code", "Plant", "Followed"], sites.map((s) => [s.code, s.name, yes(!tracked.length || tracked.includes(s.code))]), [1]),
    ];
  },
  "/ds/activity": async ({ ds }) => {
    const user = need(ds);
    const rows = await dsDb(user).auditLog.findMany({
      where: { NOT: { entityType: "ClientSetting", after: { path: ["key"], string_ends_with: "_last" } } },
      orderBy: { createdAt: "desc" },
      take: EXPORT_MAX_ROWS,
    });
    const ids = [...new Set(rows.flatMap((r) => (r.userId ? [r.userId] : [])))];
    const people = await systemDb("activity-names").user.findMany({ where: { id: { in: ids } }, select: { id: true, fullName: true } });
    const names = new Map(people.map((p) => [p.id, p.fullName]));
    return [
      sheet(
        "Activity log",
        ["When", "Who", "Area", "Record", "Action", "Changes", "Reason"],
        rows
          .map((r) => toActivity(r, names))
          .filter((a) => a.area !== "Session")
          .map((a) => [
            time(a.at, user.client.timeZone),
            a.who,
            a.area,
            a.label,
            a.action,
            // Excel refuses a cell of more than 32,767 characters.
            a.changes.map((c) => `${c.field}: ${c.from || "(empty)"} to ${c.to || "(empty)"}`).join("; ").slice(0, 32_000),
            a.reason,
          ]),
      ),
    ];
  },
  "/ds/users": async ({ ds }) => {
    const user = need(ds);
    if (!canManageUsers(user)) throw new ForbiddenError("This page is not available to you.");
    const tz = user.client.timeZone;
    const [people, requests, log] = await Promise.all([usersService.list(user), usersService.requests(user), usersService.loginLog(user)]);
    return [
      sheet(
        "People",
        ["Name", "Email", "Role", "Clients", "Transporters", "Can sign in", "Last sign-in"],
        people.map((p) => [p.fullName, p.email, DS_ROLE_LABEL[p.role], p.clients.join(", "), p.transporters.join(", "), yes(p.isActive), time(p.lastLoginAt, tz)]),
      ),
      sheet("Access requests", ["Name", "Email", "Status", "Asked on"], requests.map((r) => [r.name, r.email, r.status, time(r.createdAt, tz)])),
      sheet("Sign-in log", ["When", "Signed in as", "Result"], log.map((x) => [time(x.at, tz), x.username, x.ok ? "Signed in" : "Refused"])),
    ];
  },
  "/roles": async ({ user }) => [
    sheet(
      "Roles",
      ["Role", "Description", "Based on", "People", "Rights"],
      (await rolesService.list(dbFor(user))).map((r) => [r.name, r.description, ROLE_LABEL[r.baseRole], r.memberCount, r.permissions.join(", ")]),
    ),
  ],
  "/checklists": async ({ user }) => [
    sheet(
      "Checklists",
      ["Checklist", "In use", "Step", "Item"],
      (await checklistsService.list(dbFor(user), {})).flatMap((c) => c.items.map((item, i) => [c.name, yes(c.isActive), i + 1, item])),
    ),
  ],
  "/companies": async ({ user }) => [
    sheet(
      "Companies",
      ["Company", "Email", "Phone", "Address", "Time zone", "Currency", "Tax (%)", "People", "Active", "Added on"],
      (await companiesService.list(dbFor(user), user)).map((c) => [c.name, c.email, c.phone, c.address, c.timeZone, c.currency, c.taxPercent, c.userCount, yes(c.isActive), c.createdAt.slice(0, 10)]),
      [3],
    ),
  ],
};

function need(ds: DsUser | null): DsUser {
  if (!ds) throw new ForbiddenError("This page is not available to you.");
  return ds;
}

/** The counters and charts of the page, on the first sheet. */
export function summarySheet(dash: Dash, scope: string): SheetSpec {
  const rows: Cell[][] = [["Counted for", scope, null, ""]];
  if (dash.note) rows.push(["Note", dash.note, null, ""]);
  for (const c of dash.counters) rows.push(["Counter", c.label, c.value, c.hint]);
  for (const chart of dash.charts)
    for (const r of chart.kind === "share" ? chart.parts : chart.rows) rows.push([chart.title, r.label, r.value, ""]);
  return { name: "Summary", headers: ["Part", "Name", "Value", "About"], widths: [36, 40, 14, 44], rows };
}

/** One sheet per list of the page. The caller has already checked that this person may open and export it. */
export function sheetsOf(page: string, c: ExportContext): Promise<SheetSpec[]> {
  let lists: Promise<DsLists> | null = null;
  return BUILD[page]({ ...c, lists: () => (lists ??= loadFleet(need(c.ds)).then((f) => new DsLists(need(c.ds), f))) });
}

export const EXPORT_PAGES = Object.keys(BUILD);
