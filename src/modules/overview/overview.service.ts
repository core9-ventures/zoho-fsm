import "server-only";
import { cache } from "react";
import { dayLabel, lastDays, perDay, tally, top } from "./overview.time";
import type { Chart, Counter, Dash, List } from "./overview.types";
import { dbFor, type CurrentUser } from "@/lib/auth";
import { dbFor as dsDbFor, type CurrentUser as DsUser } from "@/lib/ds/auth";
import { formatMoney } from "@/lib/money";
import { fieldHidden } from "@/lib/ds/permissions";
import { isTopAdmin, ROLE_LABEL } from "@/lib/roles";
import { OPEN_WORK_ORDER_STATUSES, PRIORITY_LABEL, WORK_ORDER_STATUS_LABEL } from "@/lib/statuses";
import { dayRangeUtc, formatIn, todayIn } from "@/lib/tz";
import { attendanceService } from "@/modules/attendance";
import { toVerify } from "@/modules/ds/copilot";
import { billingPack, qLabel } from "@/modules/ds/dnotes";
import { dashboardContext, loadFleet, type Fleet } from "@/modules/ds/fleet";
import { INSTALL_TYPES, SERVICE_TYPES } from "@/modules/ds/fleet/derive";
import { lastMonths, monthLabel, recordsPerMonth } from "@/modules/ds/fleet/records-filter";
import { oldData } from "@/modules/ds/old-data/old-data.service";
import { picturesService } from "@/modules/ds/pictures/pictures.service";
import { usersService } from "@/modules/ds/users";
import { ND_STATUS_LABEL, ndFixedService, ndIdleService, ndService, ndSourceIsLive, siteName } from "@/modules/nd";
import { photoChangesService } from "@/modules/photo-changes";
import { canSeeMoney, reportsService } from "@/modules/reports";
import { inHealthTab, KIND_KEYS, KINDS, per30, periodOf, SAFETY_TYPES, SCORE_DAYS, TOWER_HOURS, towerScope, towerService, trendsService, type HealthTab } from "@/modules/tower";

/**
 * The counters and charts on the screens of each sub-module. Read only. Each number uses the same rule as the page it opens, and is left out
 * when that page is not in the person's own menu (`open`), so a dashboard never shows more than the pages do.
 */
export type OverviewContext = {
  user: CurrentUser;
  /** The same person in DriveSense, with the picked client and fleets; null without DriveSense access. */
  ds: DsUser | null;
  /** Whether this page is in the person's menu. */
  open: (href: string) => boolean;
};

const TZ = "Asia/Karachi";
/** ND has its own plants and does not follow the client picker. */
const ND = "Nestlé Dedicated";
const DAY = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY);
const dayOf = (d: Date) => formatIn(d, TZ, "yyyy-MM-dd");
const bars = (title: string, rows: { label: string; value: number; href?: string }[]): Chart => ({ kind: "bars", title, rows });
const entries = (rows: [string, number][], href?: (label: string) => string | undefined) =>
  top(rows.map(([label, value]) => ({ label, value, href: href?.(label) })));
const vehicleHref = (c: OverviewContext, code: string) => (c.open("/ds/fleet") ? `/ds/fleet/${encodeURIComponent(code)}` : undefined);
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** Collects the numbers this person may see: one behind a page that is not in their menu is dropped. */
function counters(c: OverviewContext) {
  const list: Counter[] = [];
  return {
    list,
    add(page: string, query: string, counter: Omit<Counter, "href">) {
      if (c.open(page)) list.push({ ...counter, href: query ? `${page}?${query}` : page });
    },
  };
}

const dsOf = (c: OverviewContext) => {
  if (!c.ds) throw new Error("No DriveSense access.");
  return c.ds;
};
const numbersOf = cache((fleet: Fleet) => dashboardContext(fleet));
export const fleetOf = async (c: OverviewContext) => {
  const fleet = await loadFleet(dsOf(c));
  return { fleet, n: numbersOf(fleet) };
};
const months = (fleet: Fleet, types: readonly string[], title: string): Chart => {
  const last = lastMonths(fleet.today, 6);
  const done = fleet.fRecords.filter((r) => r.status === "Submitted");
  return { kind: "columns", title, rows: recordsPerMonth(done, types, last).map(([m, value]) => ({ label: monthLabel(m), value })) };
};
const thisQuarter = (fleet: Fleet, types: readonly string[]) =>
  fleet.fRecords.filter((r) => r.status === "Submitted" && types.includes(r.type) && !!r.date && r.date >= quarterStart(fleet.today));
const quarterStart = (today: string) =>
  `${today.slice(0, 4)}-${String(Math.floor((Number(today.slice(5, 7)) - 1) / 3) * 3 + 1).padStart(2, "0")}-01`;

// Work ---------------------------------------------------------------------------------------------------------------

async function jobs(c: OverviewContext): Promise<Dash> {
  const db = dbFor(c.user);
  const now = new Date();
  const k = await reportsService.kpis(db, c.user, now);
  const soon = new Date(`${dayOf(new Date(now.getTime() + 14 * DAY))}T00:00:00Z`);
  const [requests, plans, late, priority] = await Promise.all([
    c.open("/requests") ? db.serviceRequest.count({ where: { status: { in: ["NEW", "ESTIMATED"] } } }) : 0,
    c.open("/maintenance") ? db.maintenancePlan.count({ where: { isActive: true, nextDueDate: { lte: soon } } }) : 0,
    c.open("/work-orders")
      ? db.workOrder.findMany({
          where: { status: { in: OPEN_WORK_ORDER_STATUSES }, dueDate: { lt: now } },
          select: { id: true, number: true, title: true, dueDate: true, customer: { select: { name: true } } },
          orderBy: { dueDate: "asc" },
          take: 6,
        })
      : [],
    c.open("/work-orders")
      ? db.workOrder.groupBy({ by: ["priority"], where: { status: { in: OPEN_WORK_ORDER_STATUSES } }, _count: true })
      : [],
  ]);
  const n = counters(c);
  n.add("/work-orders", "status=open", { label: "Open jobs", value: k.openWorkOrders, hint: "Not completed yet" });
  n.add("/work-orders", "status=overdue", { label: "Overdue jobs", value: k.overdueWorkOrders, hint: "Open and past the due date", tone: "r", todo: "Finish them or give a new date" });
  n.add("/dispatch", "", { label: "Planned today", value: k.visitsToday, hint: `${k.visitsDoneToday} done so far` });
  n.add("/requests", "status=open", { label: "Open requests", value: requests, hint: "Not turned into a job yet", tone: "a", todo: "Turn them into jobs" });
  n.add("/work-orders", "status=COMPLETED", { label: "Waiting for check", value: k.awaitingQa, hint: "Completed, not closed yet", tone: "a", todo: "Check the work and close it" });
  n.add("/maintenance", "", { label: "Maintenance plans due", value: plans, hint: "Due by two weeks from today", todo: "Plan the visits" });
  const charts: Chart[] = [];
  if (c.open("/work-orders"))
    charts.push(
      { kind: "columns", title: "Jobs completed, last 14 days", rows: k.completedPerDay.map((d) => ({ label: dayLabel(d.day), value: d.count })) },
      bars(
        "Jobs by status",
        k.byStatus.map((s) => ({ label: WORK_ORDER_STATUS_LABEL[s.status as keyof typeof WORK_ORDER_STATUS_LABEL], value: s.count, href: `/work-orders?status=${s.status}` })),
      ),
      bars("Open jobs by priority", (["HIGH", "MEDIUM", "LOW"] as const).map((p) => ({ label: PRIORITY_LABEL[p], value: priority.find((x) => x.priority === p)?._count ?? 0 }))),
    );
  return {
    counters: n.list,
    charts,
    whole: true,
    list: c.open("/work-orders")
      ? {
          title: "Longest overdue",
          empty: "No job is overdue.",
          more: "/work-orders?status=overdue",
          rows: late.map((w) => ({ href: `/work-orders/${w.id}`, title: `${w.number} ${w.title}`, note: `${w.customer.name}, due ${formatIn(w.dueDate!, TZ, "d MMM")}` })),
        }
      : undefined,
  };
}

async function visits(c: OverviewContext): Promise<Dash> {
  const { fleet } = await fleetOf(c);
  const types = [...INSTALL_TYPES, ...SERVICE_TYPES];
  const month = fleet.today.slice(0, 7);
  const sent = fleet.fRecords.filter((r) => r.status === "Submitted");
  const waiting = fleet.fRecords.filter((r) => r.status !== "Submitted");
  // These lists are on the Service and Installation pages; without them the number stands alone.
  const service = c.open("/ds/service");
  const verify = toVerify(fleet).length;
  const quarter = thisQuarter(fleet, types);
  const charts: Chart[] = [months(fleet, types, "Visits per month"), bars("Visits this quarter by type", tally(quarter, (r) => r.type))];
  if (!fieldHidden(dsOf(c), "tech")) charts.push(bars("Visits this quarter by technician", tally(quarter, (r) => r.techName)));
  return {
    counters: [
      { label: "Visits today", value: sent.filter((r) => r.date === fleet.today).length, hint: "Submitted, dated today" },
      { label: "Visits this month", value: sent.filter((r) => r.date?.startsWith(month)).length, hint: "Service and installation" },
      { label: "Not submitted yet", value: waiting.length, hint: "Drafts, planned and in progress", tone: "a" },
      { label: "To verify", value: verify, hint: "Made from messages, waiting for a person", tone: "a", href: c.open("/ds/records/paste") ? "/ds/records/verify" : undefined, todo: "Check them and save" },
    ],
    charts,
    list: {
      title: "Not submitted yet, oldest first",
      empty: "Every visit is submitted.",
      rows: waiting
        .sort((a, b) => (a.date ?? "9").localeCompare(b.date ?? "9"))
        .slice(0, 6)
        .map((r) => ({
          href: service ? `/ds/records/${encodeURIComponent(r.id)}` : undefined,
          title: r.plate || "No vehicle",
          note: [r.type, r.status, r.date ? dayLabel(r.date) : "no date"].join(", "),
        })),
    },
  };
}

// Vehicles -----------------------------------------------------------------------------------------------------------

async function register(c: OverviewContext): Promise<Dash> {
  const n = counters(c);
  const charts: Chart[] = [];
  let list: List | undefined;
  if (c.open("/ds/fleet")) {
    const { fleet, n: k } = await fleetOf(c);
    n.add("/ds/fleet", "", { label: "Vehicles", value: k.totalFleet, hint: "In the register" });
    n.add("/ds/fleet", "status=Active", { label: "Active", value: k.active, hint: "Device installed", tone: "g" });
    n.add("/ds/fleet", "status=Pending+Installation", { label: "Waiting for a device", value: k.pending, hint: "No device installed yet", tone: "a", ask: "Make them available for installation" });
    n.add("/ds/fleet", "scope=outside", { label: "Not in the register", value: k.outside, hint: "Serviced, but not on the device list", tone: "a" });
    const link = (key: string) => (label: string) => `/ds/fleet?${new URLSearchParams({ [key]: label })}`;
    charts.push(
      bars("Vehicles by transporter", entries(k.byTransporter, (l) => (l === "Not recorded" ? undefined : link("transporter")(l)))),
      bars("Vehicles by fleet", entries(k.byFleet)),
      bars("Vehicles by region", tally(fleet.fVehicles, (v) => v.region)),
    );
    const pending = fleet.fVehicles.filter((v) => v.fleetStatus === "Pending Installation");
    list = {
      title: "Waiting for a device",
      empty: "Every vehicle has a device.",
      more: "/ds/fleet?status=Pending+Installation",
      rows: pending.slice(0, 6).map((v) => ({ href: vehicleHref(c, v.id), title: v.plate, note: v.transporter || "No transporter" })),
    };
  }
  if (c.open("/customers"))
    n.add("/customers", "", { label: "Customers", value: await dbFor(c.user).customer.count({ where: { isActive: true } }), hint: "All active customers" });
  if (c.open("/assets"))
    n.add("/assets", "", { label: "Assets", value: await dbFor(c.user).asset.count(), hint: "All customers" });
  return { counters: n.list, charts, list };
}

async function service(c: OverviewContext): Promise<Dash> {
  const { fleet, n: k } = await fleetOf(c);
  const n = counters(c);
  const page = "/ds/service";
  // The quarterly numbers mean something only once this client has services recorded.
  const tracked = fleet.records.some((r) => r.module === "Service");
  if (tracked) {
    n.add(page, "tab=cycle&done=yes", { label: "Serviced this quarter", value: k.servicedQ, hint: `${k.completionPct}% of ${k.requiringService} due`, tone: "g" });
    n.add(page, "tab=cycle&done=no", { label: "Still to service", value: k.notYetServiced, hint: "Due this quarter, no visit yet", tone: "a", todo: "Plan the service", who: "visit", ask: "Make them available for service" });
    n.add(page, "tab=cycle&rag=r", { label: "Missed last quarter", value: k.missed.length, hint: "And still not visited", tone: "r", todo: "Service these first", who: "visit", ask: "Send these first, they were missed last quarter" });
    n.add(page, "tab=redo&period=quarter", { label: "Extra visits", value: k.redoThisQuarter, hint: "After the first visit this quarter" });
  }
  const tamper = !fieldHidden(dsOf(c), "tamper");
  if (tamper) n.add(page, "tab=tampering&period=all", { label: "Open tampering cases", value: k.tamper.open, hint: `${k.tamper.total} cases in all`, tone: "r", todo: "Follow up the tampering", who: "call", ask: "Check these with your transporter" });
  const charts: Chart[] = [];
  if (tracked) {
    charts.push(
      months(fleet, SERVICE_TYPES, "Service visits per month"),
      bars("Still to service, by transporter", tally([...k.toDo, ...k.missed], (v) => v.transporter)),
    );
  }
  if (tamper && k.tamper.total) charts.push(bars("Tampering by part", entries(k.tamperByComponent)));
  return {
    counters: n.list,
    charts,
    note: tracked ? undefined : "No service visits are recorded for this client yet.",
    list: tracked
      ? {
          title: "Missed last quarter, still not visited",
          empty: "No vehicle was missed.",
          more: `${page}?tab=cycle&rag=r`,
          rows: k.missed.slice(0, 6).map((v) => ({ href: vehicleHref(c, v.id), title: v.plate, note: v.transporter || "No transporter" })),
        }
      : undefined,
  };
}

async function installation(c: OverviewContext): Promise<Dash> {
  const n = counters(c);
  const charts: Chart[] = [];
  let list: List | undefined;
  // The client's own page: under Installations for FieldServe staff, else in the DriveSense part.
  const page = ["/ds/installation", "/installations/drivesense"].find((p) => c.open(p));
  if (page && c.ds) {
    const { fleet, n: k } = await fleetOf(c);
    const quarter = thisQuarter(fleet, INSTALL_TYPES);
    n.add(page, "period=month", { label: "Installed this month", value: k.installsThisMonth, hint: "New installations", tone: "g" });
    n.add(page, "tab=backlog", { label: "Still to install", value: k.backlog, hint: "Vehicles and visits waiting", tone: "a", todo: "Plan the installations", who: "visit" });
    n.add(page, "", { label: "Removed this quarter", value: quarter.filter((r) => r.type === "Device Removal").length, hint: "Device removals" });
    charts.push(months(fleet, INSTALL_TYPES, "Installation visits per month"), bars("This quarter by type", tally(quarter, (r) => r.type)));
  }
  if (c.open("/installations")) {
    const db = dbFor(c.user);
    const from = new Date(`${todayIn(TZ).slice(0, 7)}-01T00:00:00Z`);
    const [hold, approve, pictureChanges, made, held] = await Promise.all([
      db.installation.count({ where: { status: "ON_HOLD" } }),
      db.installation.count({ where: { status: "IN_APPROVAL" } }),
      photoChangesService.waiting(db),
      db.installation.groupBy({ by: ["city"], where: { installDate: { gte: from } }, _count: true }),
      db.installation.findMany({
        where: { status: "ON_HOLD" },
        select: { id: true, vehicleNo: true, holdReason: true, holdAt: true },
        orderBy: { holdAt: "asc" },
        take: 6,
      }),
    ]);
    if (isTopAdmin(c.user)) n.add("/installations", "status=IN_APPROVAL", { label: "Waiting for approval", value: approve, hint: "Completed again after an office hold", tone: "a", todo: "Check them and approve", shared: true });
    if (isTopAdmin(c.user) && pictureChanges) n.add("/installations/photo-changes", "", { label: "Picture changes", value: pictureChanges, hint: "A technician sent a new picture", tone: "a", todo: "Compare and approve", shared: true });
    n.add("/installations", "status=ON_HOLD", { label: "On hold", value: hold, hint: "Field records, all clients", tone: "a", todo: "Solve the reason and finish", shared: true });
    n.add("/installations", "", { label: "Field records this month", value: made.reduce((s, m) => s + m._count, 0), hint: "From the technician app, all clients" });
    charts.push(bars("Field records this month by city, all clients", top(made.map((m) => ({ label: m.city || "Not recorded", value: m._count })))));
    list = {
      title: "On hold, oldest first",
      empty: "Nothing is on hold.",
      more: "/installations?status=ON_HOLD",
      rows: held.map((h) => ({ title: h.vehicleNo, note: [h.holdReason, h.holdAt && dayLabel(dayOf(h.holdAt))].filter(Boolean).join(", ") || "No reason given", href: "/installations?status=ON_HOLD" })),
    };
  }
  return { counters: n.list, charts, list };
}

async function attendance(c: OverviewContext): Promise<Dash> {
  const k = await attendanceService.numbers(dbFor(c.user), c.user, lastDays(todayIn(TZ), 14));
  const n = counters(c);
  n.add("/attendance", "", { label: "On duty now", value: k.onDuty, hint: "Started and not ended", tone: "g" });
  n.add("/attendance", "", { label: "Not started today", value: k.missing, hint: "Technicians without attendance today" });
  n.add("/attendance", "", { label: "Forgot to end", value: k.forgotten, hint: "Still open from an earlier day", tone: "r", todo: "Enter the time they ended", shared: true });
  n.add("/attendance/team", "", { label: "Location check off", value: k.checkOff, hint: "May start anywhere", tone: "a" });
  n.add("/attendance/team", "", { label: "No work place", value: k.noPlace, hint: "Only their jobs count as places" });
  return {
    counters: n.list,
    charts: [{ kind: "columns", title: "Technicians at work, last 14 days", rows: k.perDay.map((d) => ({ label: dayLabel(d.day), value: d.value })) }],
    whole: true,
  };
}

async function pictures(c: OverviewContext): Promise<Dash> {
  const { fleet } = await fleetOf(c);
  const all = await picturesService.all(dsOf(c), fleet);
  const n = counters(c);
  const page = "/ds/pictures";
  const withPicture = new Set(all.flatMap((p) => p.visit.code || []));
  const bare = thisQuarter(fleet, [...INSTALL_TYPES, ...SERVICE_TYPES]).filter((r) => !withPicture.has(r.id));
  n.add(page, "", { label: "Pictures", value: all.length, hint: `On ${plural(withPicture.size, "visit")}` });
  n.add(page, "label=none", { label: "Without a label", value: all.filter((p) => !p.category).length, hint: "Before, After or another label", tone: "a" });
  n.add(page, "show=broken", { label: "Cannot be shown", value: all.filter((p) => p.state !== "ok").length, hint: "File missing or damaged", tone: "r", todo: "Upload the pictures again" });
  n.list.push({ label: "Visits without pictures", value: bare.length, hint: "Submitted this quarter", tone: "a" });
  const last = lastMonths(fleet.today, 6);
  return {
    counters: n.list,
    charts: [
      bars("Pictures by label", tally(all, (p) => p.category ?? "No label").map((r) => ({ ...r, href: r.label === "Other" ? undefined : `${page}?${new URLSearchParams({ label: r.label === "No label" ? "none" : r.label })}` }))),
      { kind: "columns", title: "Pictures by month of the visit", rows: last.map((m) => ({ label: monthLabel(m), value: all.filter((p) => p.visit.date?.startsWith(m)).length })) },
    ],
    list: {
      title: "Visits this quarter without pictures",
      empty: "Every visit this quarter has a picture.",
      rows: bare.slice(0, 6).map((r) => ({ href: c.open("/ds/service") ? `/ds/records/${encodeURIComponent(r.id)}` : undefined, title: r.plate || "No vehicle", note: `${r.type}, ${r.date ? dayLabel(r.date) : "no date"}` })),
    },
  };
}

// Control tower ------------------------------------------------------------------------------------------------------

async function health(c: OverviewContext): Promise<Dash> {
  const rows = await towerService.health(dbFor(c.user), c.user, c.ds ? towerScope(c.ds) : {});
  const page = "/tower/health";
  const count = (t: HealthTab) => rows.filter((r) => inHealthTab(r, t)).length;
  const offline = rows.filter((r) => r.state === "OFFLINE");
  const online = count("online");
  const known = online + offline.length;
  const n = counters(c);
  n.add(page, "tab=online", { label: "Online", value: online, hint: known ? `${Math.floor((online / known) * 100)}% of ${known.toLocaleString()} read` : "Nothing read yet", tone: "g" });
  n.add(page, "tab=offline", { label: "Offline", value: offline.length, hint: `No signal for ${TOWER_HOURS} hours`, tone: "r", todo: "Check the device or plan a visit" });
  n.add(page, "tab=silent", { label: "Not alerting", value: count("silent"), hint: "Online, but no alerts", tone: "a", todo: "Test the device" });
  n.add(page, "tab=camera", { label: "Camera blocked", value: count("camera"), hint: `In the last ${TOWER_HOURS} hours`, tone: "a", todo: "Ask the transporter to clear the camera" });
  const seen = (r: (typeof rows)[number]) => r.tower?.lastSeenAt?.getTime() ?? 0;
  return {
    counters: n.list,
    whole: !c.ds,
    charts: [bars("Offline by transporter", tally(offline, (r) => r.transporter))],
    list: {
      title: "Offline the longest",
      empty: "No vehicle is offline.",
      more: `${page}?tab=offline`,
      rows: [...offline].sort((a, b) => seen(a) - seen(b)).slice(0, 6).map((r) => ({
        href: `${page}?${new URLSearchParams({ tab: "offline", search: r.plate })}`,
        title: r.plate,
        note: `${r.transporter || "No transporter"}, ${r.tower?.lastSeenAt ? `last online ${formatIn(r.tower.lastSeenAt, TZ, "d MMM yyyy")}` : "never online"}`,
      })),
    },
  };
}

async function safety(c: OverviewContext): Promise<Dash> {
  const db = dbFor(c.user);
  const page = "/tower/safety";
  const view = c.ds ? towerScope(c.ds) : {};
  const days = lastDays(todayIn(TZ), 14);
  const [cases, counts, rows] = await Promise.all([
    towerService.cases(db, c.user, view),
    towerService.alertCounts(db, c.user, days, view),
    towerService.health(db, c.user, view),
  ]);
  const risky = rows
    .filter((r) => r.state !== "OUT" && (counts.points.get(r.id) ?? 0) > 0)
    .sort((a, b) => counts.points.get(b.id)! - counts.points.get(a.id)!);
  const n = counters(c);
  n.add(page, "tab=alerts&severity=HIGH&status=NEW", { label: "High, not reviewed", value: counts.highNew, hint: `Last ${SCORE_DAYS} days`, tone: "r", todo: "Review the alerts" });
  n.add(page, "tab=alerts", { label: "Driving alerts", value: counts.total, hint: `Last ${SCORE_DAYS} days, reviewed or not` });
  n.add(page, "tab=risk", { label: "Vehicles with alerts", value: risky.length, hint: `Of ${rows.length.toLocaleString()} followed`, tone: "a" });
  n.add(page, "tab=cases", { label: "Open follow-ups", value: cases.filter((x) => !x.closedAt).length, hint: "With the transporter or us", tone: "a", todo: "Close them with the transporter" });
  return {
    counters: n.list,
    whole: !c.ds,
    charts: [
      { kind: "columns", title: "Driving alerts per day", rows: days.map((d, i) => ({ label: dayLabel(d), value: counts.perDay[i] })) },
      bars("Last 14 days by type", top(counts.types.map((t) => ({ label: SAFETY_TYPES[t.type]?.label ?? t.type, value: t.count })), 9)),
    ],
    list: {
      title: "Highest risk points",
      empty: "No driving alerts in this period.",
      more: `${page}?tab=risk`,
      rows: risky.slice(0, 6).map((r) => ({
        href: `${page}?${new URLSearchParams({ tab: "alerts", search: r.plate })}`,
        title: r.plate,
        note: `${counts.points.get(r.id)!.toLocaleString()} points, ${r.transporter || r.customer.shortName || r.customer.name}`,
      })),
    },
  };
}

async function trends(c: OverviewContext): Promise<Dash> {
  const page = "/tower/trends";
  const { from, to } = periodOf("6m", "", "");
  const { t, priority } = await trendsService.view(dbFor(c.user), c.user, c.ds ? towerScope(c.ds) : {}, { from, to });
  if (!t.vehicles.length) return { counters: [], charts: [], whole: !c.ds, note: "No alert history has been read for this client yet." };
  const one = (n: number) => Math.round(n * 10) / 10;
  const n = counters(c);
  n.add(page, "", { label: "Violations per vehicle a month", value: one(t.rate), hint: "Last 6 months" });
  n.add(page, "tab=priority", { label: "Critical vehicles", value: priority.filter((x) => x.priority === "Critical").length, hint: "Act on these first", tone: "r" });
  n.add(page, "tab=vehicles&band=Risky", { label: "Risky vehicles", value: t.bands.Risky, hint: `Of ${t.vehicles.length.toLocaleString()} in service`, tone: "a" });
  return {
    counters: n.list,
    whole: !c.ds,
    charts: [
      { kind: "columns", title: "Violations per vehicle, by month", rows: t.months.filter((m) => m.days > 0).map((m) => ({ label: m.label, value: one(m.rate) })) },
      bars("By type, per vehicle a month", KIND_KEYS.map((k) => ({ label: KINDS[k].label, value: one(per30(t.counts[k] ?? 0, t.days)) })).sort((a, b) => b.value - a.value)),
    ],
  };
}

// Devices ------------------------------------------------------------------------------------------------------------

async function deviceRegister(c: OverviewContext): Promise<Dash> {
  const { fleet } = await fleetOf(c);
  const page = "/ds/devices";
  const stage = (...s: string[]) => fleet.fDevices.filter((d) => s.includes(d.stage ?? "")).length;
  const n = counters(c);
  n.add(page, "", { label: "Devices", value: fleet.fDevices.length, hint: "Every serial in the register" });
  n.add(page, "stage=Installed", { label: "Installed", value: stage("Installed"), hint: "On a vehicle", tone: "g" });
  n.add(page, "stage=Available", { label: "Available", value: stage("Available"), hint: "Ready to install" });
  n.add(page, "", { label: "In repair", value: stage("Removed", "Awaiting Repair", "Under Repair", "Repaired"), hint: "Removed, waiting, under repair or repaired", tone: "a" });
  return {
    counters: n.list,
    charts: [
      bars("Devices by stage", tally(fleet.fDevices, (d) => d.stage).map((r) => ({ ...r, href: ["Other", "Not recorded"].includes(r.label) ? undefined : `${page}?${new URLSearchParams({ stage: r.label })}` }))),
      bars("Devices by type", tally(fleet.fDevices, (d) => d.type)),
      bars("Devices by owner", tally(fleet.fDevices, (d) => d.ownership as string | null)),
    ],
  };
}

async function stock(c: OverviewContext): Promise<Dash> {
  const n = counters(c);
  const charts: Chart[] = [];
  const page = "/ds/inventory";
  if (c.open(page)) {
    const { fleet, n: k } = await fleetOf(c);
    const last = lastMonths(fleet.today, 6);
    const moves = await dsDbFor(dsOf(c)).deviceMove.findMany({ where: { at: { gte: dayRangeUtc(`${last[0]}-01`, TZ).start } }, select: { at: true, serial: true } });
    // A person limited to some transporters sees the moves of their own devices only.
    const mine = new Set(fleet.fDevices.map((d) => d.serial));
    const seen = (fleet.scope.length ? moves.filter((m) => mine.has(m.serial)) : moves).map((m) => dayOf(m.at).slice(0, 7));
    n.add(page, "stage=Available,Allocated,Repaired", { label: "In stock", value: k.stock, hint: "Available, allocated or repaired", tone: "g" });
    n.add(page, "stage=Available", { label: "Ready to install", value: k.available, hint: "Available now", tone: k.available < 5 ? "a" : "" });
    n.add(page, "stage=Under+Repair", { label: "Under repair", value: k.underRepair, hint: "With the repair vendor", tone: "a" });
    n.add(page, "stage=Awaiting+Repair,Removed", { label: "Waiting for repair", value: k.awaitingRepair, hint: "Out of the vehicle, not sent yet", tone: "a", todo: "Send them for repair" });
    charts.push(
      bars("Stock by store", entries(k.stockByStore)),
      { kind: "columns", title: "Device movements per month", rows: last.map((m) => ({ label: monthLabel(m), value: seen.filter((x) => x === m).length })) },
      bars("All devices by stage", entries(k.byStage, (s) => `${page}?${new URLSearchParams({ stage: s })}`)),
    );
  }
  if (c.open("/devices")) {
    const groups = await dbFor(c.user).device.groupBy({ by: ["status"], where: { archived: false }, _count: true });
    const of = (s: string) => groups.find((g) => g.status === s)?._count ?? 0;
    n.add("/devices", "status=FREE", { label: "Installation stock", value: of("FREE"), hint: "In stock, all clients" });
    n.add("/devices", "status=FAULTY", { label: "Faulty", value: of("FAULTY"), hint: "Marked faulty, all clients", tone: "r", todo: "Repair or scrap them", shared: true });
  }
  return { counters: n.list, charts };
}

// ND trips -----------------------------------------------------------------------------------------------------------

/** The plants ND follows as a filter; nothing when it follows every plant. */
async function trackedWhere(c: OverviewContext) {
  const rule = await dbFor(c.user).ndFixedRule.findFirst({ select: { trackedSites: true } });
  return rule?.trackedSites.length ? { site: { in: rule.trackedSites } } : {};
}

async function trips(c: OverviewContext): Promise<Dash> {
  // Sample trips are for trying the Trip monitoring page: nobody may be sent to call a transporter about them.
  if (!ndSourceIsLive())
    return { counters: [], charts: [], note: "DriveSense is not connected, so there are no real trips to show yet." };
  const watch = await ndService.tamperWatch(dbFor(c.user), c.user);
  const page = "/nd/tamper";
  if (watch.error && !watch.trips.length) return { counters: [], charts: [], note: `The trips could not be read. ${watch.error}` };
  const warned = watch.trips.filter((t) => t.alerts.length);
  const n = counters(c);
  n.add(page, "tab=trips", { label: "On the road", value: watch.trips.length, hint: "Trips in progress" });
  if (!watch.error) {
    n.add(page, "", { label: "With a tamper warning", value: warned.length, hint: "During this trip", tone: "r", todo: "Check these vehicles now", who: "call" });
    n.add(page, "", { label: "Warnings", value: warned.reduce((s, t) => s + t.alerts.length, 0), hint: "On trips in progress", tone: "a" });
  }
  return {
    counters: n.list,
    whole: ND,
    note: watch.error ? `The warnings could not be read. ${watch.error}` : undefined,
    charts: [
      bars("Trips by plant", tally(watch.trips, (t) => siteName(t.site))),
      ...(watch.error ? [] : [bars("Vehicles with a warning, by transporter", tally(warned, (t) => t.transporter))]),
    ],
    list: watch.error
      ? undefined
      : {
          title: "Newest tamper warnings",
          empty: "No trip in progress has a tamper warning.",
          more: page,
          rows: warned.slice(0, 6).map((t) => ({ href: `${page}?${new URLSearchParams({ vehicle: t.vehicleNo })}`, title: t.vehicleNo, note: `${t.alerts[0].name}, ${siteName(t.site)}` })),
        },
  };
}

async function testing(c: OverviewContext): Promise<Dash> {
  const db = dbFor(c.user);
  const page = "/nd/entries";
  const where = await trackedWhere(c);
  const days = lastDays(todayIn(TZ), 14);
  const [k, recent, sites, stuck] = await Promise.all([
    ndService.counts(db, c.user),
    db.ndEntry.findMany({ where: { ...where, createdAt: { gte: dayRangeUtc(days[0], TZ).start } }, select: { createdAt: true } }),
    db.ndEntry.groupBy({ by: ["site"], where: { ...where, createdAt: { gte: ago(30) } }, _count: true }),
    db.ndEntry.findMany({
      where: { ...where, testStatus: { in: ["NOT_OK", "ESCALATED"] } },
      select: { id: true, vehicleNo: true, site: true, testStatus: true },
      orderBy: { createdAt: "desc" },
      take: 6,
    }),
  ]);
  const made = perDay(recent.map((r) => dayOf(r.createdAt)), days);
  const n = counters(c);
  n.add(page, "", { label: "Entries today", value: made[made.length - 1].value, hint: `${k.ALL.toLocaleString()} in all` });
  n.add(page, "status=OK", { label: ND_STATUS_LABEL.OK, value: k.OK, hint: "All entries", tone: "g" });
  n.add(page, "status=NOT_OK", { label: ND_STATUS_LABEL.NOT_OK, value: k.NOT_OK, hint: "All entries", tone: "r" });
  n.add(page, "status=ESCALATED", { label: ND_STATUS_LABEL.ESCALATED, value: k.ESCALATED, hint: "All entries", tone: "a", todo: "Help the ND technicians with these" });
  return {
    counters: n.list,
    whole: ND,
    charts: [
      { kind: "columns", title: "Vehicle inspections, last 14 days", rows: made },
      bars("Entries by plant, last 30 days", top(sites.map((s) => ({ label: siteName(s.site), value: s._count, href: `${page}?${new URLSearchParams({ site: s.site })}` })))),
    ],
    list: {
      title: "Newest vehicles that did not pass",
      empty: "Every tested vehicle passed.",
      rows: stuck.map((e) => ({ href: `${page}?${new URLSearchParams({ search: e.vehicleNo })}`, title: e.vehicleNo, note: `${ND_STATUS_LABEL[e.testStatus as "NOT_OK"]}, ${siteName(e.site)}` })),
    },
  };
}

async function permanent(c: OverviewContext): Promise<Dash> {
  const [{ devices, tasks, rule }, idle] = await Promise.all([ndFixedService.overview(dbFor(c.user)), ndIdleService.overview(dbFor(c.user))]);
  const page = "/nd/redo";
  const stage = (s: string) => devices.filter((d) => d.stage === s);
  const off = [...stage("REDO"), ...stage("REMOVAL")].sort((a, b) => b.days - a.days);
  const open = (kind: string) => tasks.filter((t) => t.kind === kind).length;
  const n = counters(c);
  n.add(page, "", { label: "Permanent devices", value: devices.length, hint: "Followed by the bot" });
  n.add(page, "", { label: "Working", value: stage("OK").length, hint: `Offline ${rule.redoDays} days or less`, tone: "g" });
  n.add(page, "tab=redo", { label: "To redo", value: open("REDO"), hint: `Offline more than ${rule.redoDays} days`, tone: "a", todo: "Fix the device", who: "visit" });
  n.add(page, "tab=removal", { label: "To remove", value: open("REMOVAL"), hint: `Offline more than ${rule.removalDays} days`, tone: "r", todo: "Take the device out", who: "visit" });
  if (idle.total) n.add(page, "tab=idle", { label: "Installed, no trips", value: idle.waiting.length, hint: `No trip for more than ${rule.redoDays} days`, tone: "a", todo: "Decide: take it out, or permanent", who: "office" });
  return {
    counters: n.list,
    whole: ND,
    charts: [
      {
        kind: "share",
        title: "State of the devices",
        parts: [
          { label: "Working", value: stage("OK").length, tone: "g" },
          { label: "To redo", value: stage("REDO").length, tone: "a" },
          { label: "To remove", value: stage("REMOVAL").length, tone: "r" },
          { label: "Not known", value: stage("NOT_FOUND").length + stage("WAITING").length, tone: "" },
        ],
      },
      bars("Offline by transporter", tally(off, (d) => d.transporter)),
    ],
    list: {
      title: "Offline the longest",
      empty: "No permanent device is offline too long.",
      more: page,
      rows: off.slice(0, 6).map((d) => ({ href: `${page}?${new URLSearchParams({ tab: d.stage === "REMOVAL" ? "removal" : "redo", search: d.vehicleNo || d.deviceId })}`, title: d.vehicleNo || d.deviceId, note: `${plural(d.days, "day")}, ${d.transporter || "no transporter"}` })),
    },
  };
}

async function chat(c: OverviewContext): Promise<Dash> {
  const db = dbFor(c.user);
  const page = "/nd/chat";
  const where = await trackedWhere(c);
  const days = lastDays(todayIn(TZ), 14);
  const [recent, rows] = await Promise.all([
    ndService.recentCounts(db, c.user),
    db.ndMessage.findMany({ where: { ...where, createdAt: { gte: dayRangeUtc(days[0], TZ).start } }, select: { createdAt: true, site: true, authorKind: true } }),
  ]);
  const made = perDay(rows.map((r) => dayOf(r.createdAt)), days);
  const n = counters(c);
  n.add(page, "", { label: "Messages today", value: made[made.length - 1].value, hint: "ND technicians, team and bot" });
  n.add(page, "", { label: "Active plants", value: Object.keys(recent).length, hint: "With a message in 24 hours" });
  n.add(page, "", { label: "From ND technicians", value: rows.filter((r) => r.authorKind === "GATE").length, hint: "Last 14 days" });
  n.add(page, "", { label: "From the bot", value: rows.filter((r) => r.authorKind === "BOT").length, hint: "Last 14 days" });
  return {
    counters: n.list,
    whole: ND,
    charts: [
      { kind: "columns", title: "Messages, last 14 days", rows: made },
      bars("Messages by plant, last 14 days", tally(rows, (r) => siteName(r.site))),
    ],
  };
}

async function sites(c: OverviewContext): Promise<Dash> {
  const db = dbFor(c.user);
  const page = "/nd/sites";
  const { sites: all, tracked } = await ndService.siteChoices(db);
  const followed = tracked.length ? all.filter((s) => tracked.includes(s.code)) : all;
  const groups = await db.ndEntry.groupBy({ by: ["site"], where: { site: { in: followed.map((s) => s.code) }, createdAt: { gte: ago(30) } }, _count: true });
  const busy = new Set(groups.map((g) => g.site));
  const quiet = followed.filter((s) => !busy.has(s.code));
  const n = counters(c);
  n.add(page, "", { label: "Sites covered", value: followed.length, hint: tracked.length ? `Of ${all.length} plants` : "Every plant is followed" });
  n.add(page, "", { label: "With entries", value: busy.size, hint: "Last 30 days", tone: "g" });
  n.add(page, "", { label: "Quiet", value: quiet.length, hint: "No entry for 30 days", tone: "a" });
  return {
    counters: n.list,
    whole: ND,
    charts: [bars("Entries by tracked site, last 30 days", top(groups.map((g) => ({ label: siteName(g.site), value: g._count }))))],
    list: { title: "Quiet sites", empty: "Every tracked site has entries.", more: page, rows: quiet.slice(0, 6).map((s) => ({ title: s.name, note: "No entry for 30 days" })) },
  };
}

// Billing and reports ------------------------------------------------------------------------------------------------

async function billing(c: OverviewContext): Promise<Dash> {
  const n = counters(c);
  const charts: Chart[] = [];
  const page = "/ds/invoicing";
  // What is billed is kept per client, so there is no true number for all of them together.
  if (c.open(page) && !dsOf(c).client.ids) {
    const pack = await billingPack(dsOf(c), "services");
    const billed = pack.all.filter((r) => r.billed).length;
    const q = pack.quarter ? qLabel(pack.quarter) : "no quarter yet";
    n.add(page, "", { label: "Vehicles to bill", value: pack.all.length - billed, hint: `Service, ${q}`, tone: "a", todo: "Prepare the bill" });
    n.add(page, "", { label: "Marked as billed", value: billed, hint: `Service, ${q}`, tone: "g" });
    n.add(page, "", { label: "Without a delivery note", value: pack.all.filter((r) => !r.notes.length).length, hint: `Service, ${q}`, tone: "r", todo: "Collect the delivery notes" });
    charts.push({
      kind: "share",
      title: `Service billing, ${q}`,
      parts: [
        { label: "Billed", value: billed, tone: "g" },
        { label: "To bill", value: pack.all.length - billed, tone: "a" },
      ],
    });
  }
  const db = dbFor(c.user);
  if (c.open("/estimates")) {
    const groups = await db.estimate.groupBy({ by: ["status"], _count: true });
    n.add("/estimates", "status=SENT", { label: "Estimates waiting", value: groups.find((g) => g.status === "SENT")?._count ?? 0, hint: "Sent, no answer yet, all clients", tone: "a" });
  }
  let list: List | undefined;
  if (c.open("/invoices") && canSeeMoney(c.user)) {
    const k = await reportsService.kpis(db, c.user);
    const today = new Date(`${k.today}T00:00:00Z`);
    const unpaid = { status: { in: ["SENT", "PARTIALLY_PAID", "OVERDUE"] as ("SENT" | "PARTIALLY_PAID" | "OVERDUE")[] } };
    const [open, late, rows] = await Promise.all([
      db.invoice.count({ where: unpaid }),
      db.invoice.count({ where: { ...unpaid, dueDate: { lt: today } } }),
      db.invoice.findMany({
        where: { ...unpaid, dueDate: { lt: today } },
        select: { id: true, number: true, dueDate: true, customer: { select: { name: true } } },
        orderBy: { dueDate: "asc" },
        take: 6,
      }),
    ]);
    if (k.money) {
      n.add("/invoices", "status=open", { label: "To be paid", value: formatMoney(k.money.outstanding, k.currency), hint: `${plural(open, "invoice")}, all clients` });
      n.add("/invoices", "status=OVERDUE", { label: "Overdue", value: formatMoney(k.money.overdue, k.currency), hint: `${plural(late, "invoice")}, all clients`, tone: late ? "r" : "", todo: late ? "Ask for the payment" : undefined, shared: true });
      n.add("/invoices", "", { label: "Invoiced this month", value: formatMoney(k.money.invoicedThisMonth, k.currency), hint: "All clients" });
    }
    charts.push({
      kind: "share",
      title: "Unpaid invoices, all clients",
      parts: [
        { label: "Not due yet", value: open - late, tone: "g", href: "/invoices?status=open" },
        { label: "Overdue", value: late, tone: "r", href: "/invoices?status=OVERDUE" },
      ],
    });
    list = {
      title: "Longest overdue invoices",
      empty: "No invoice is overdue.",
      more: "/invoices?status=OVERDUE",
      rows: rows.map((i) => ({ href: `/invoices/${i.id}`, title: i.number, note: `${i.customer.name}, due ${dayLabel(i.dueDate!.toISOString().slice(0, 10))}` })),
    };
  }
  return { counters: n.list, charts, list };
}

async function reports(c: OverviewContext): Promise<Dash> {
  const n = counters(c);
  const charts: Chart[] = [];
  if (c.open("/ds/reports")) {
    const { fleet, n: k } = await fleetOf(c);
    if (fleet.records.some((r) => r.module === "Service"))
      n.add("/ds/reports", "rep=quarterly", { label: "Service completion", value: `${k.completionPct}%`, hint: `${k.servicedQ} of ${k.requiringService} due this quarter` });
    n.add("/ds/reports", "", { label: "Active vehicles", value: k.active, hint: "Device installed", tone: "g" });
    charts.push(months(fleet, [...INSTALL_TYPES, ...SERVICE_TYPES], "Visits per month"));
  }
  if (c.open("/reports")) {
    const k = await reportsService.kpis(dbFor(c.user), c.user);
    n.add("/reports", "type=work-orders", { label: "Jobs completed", value: k.completedPerDay.reduce((s, d) => s + d.count, 0), hint: "Last 14 days, all clients" });
    n.add("/reports", "type=technicians", { label: "Technician time used", value: `${k.utilisation.average}%`, hint: "Average, last 30 days" });
    if (k.money) n.add("/reports", "type=revenue", { label: "Received this month", value: formatMoney(k.money.revenueThisMonth, k.currency), hint: `${formatMoney(k.money.revenueLastMonth, k.currency)} last month` });
    charts.push(
      { kind: "columns", title: "Jobs completed, last 14 days, all clients", rows: k.completedPerDay.map((d) => ({ label: dayLabel(d.day), value: d.count })) },
      bars("Hours worked by technician, last 30 days", top(k.utilisation.technicians.map((t) => ({ label: t.name, value: Math.round(t.trackedMinutes / 60) })))),
    );
  }
  return { counters: n.list, charts };
}

// Settings -----------------------------------------------------------------------------------------------------------

async function activity(c: OverviewContext): Promise<Dash> {
  const db = dsDbFor(dsOf(c));
  const page = "/ds/activity";
  const days = lastDays(todayIn(TZ), 14);
  const rows = await db.auditLog.findMany({
    where: {
      createdAt: { gte: dayRangeUtc(days[0], TZ).start },
      // Same as the Activity page: the hourly checks are not something a person changed.
      NOT: { entityType: "ClientSetting", after: { path: ["key"], string_ends_with: "_last" } },
    },
    select: { createdAt: true, entityType: true, userId: true },
    orderBy: { createdAt: "desc" },
    take: 5000,
  });
  const made = perDay(rows.map((r) => dayOf(r.createdAt)), days);
  const n = counters(c);
  const range = (from: string) => `from=${from}&to=${days[13]}`;
  n.add(page, range(days[13]), { label: "Changes today", value: made[13].value, hint: "Made in the portal" });
  n.add(page, range(days[7]), { label: "Last 7 days", value: made.slice(7).reduce((s, d) => s + d.value, 0), hint: "Changes" });
  n.add(page, range(days[0]), { label: "Last 14 days", value: rows.length, hint: rows.length === 5000 ? "The newest 5,000 are counted" : "Changes" });
  n.add(page, "", { label: "People", value: new Set(rows.flatMap((r) => (r.userId ? [r.userId] : []))).size, hint: "Changed something in 14 days" });
  return {
    counters: n.list,
    charts: [
      { kind: "columns", title: "Changes per day", rows: made },
      bars("Changes by area, last 14 days", tally(rows, (r) => r.entityType.replace(/([a-z])([A-Z])/g, "$1 $2"))),
    ],
  };
}

async function people(c: OverviewContext): Promise<Dash> {
  const n = counters(c);
  const charts: Chart[] = [];
  let list: List | undefined;
  if (c.open("/users")) {
    const rows = await dbFor(c.user).user.findMany({ select: { role: true, isActive: true, lastLoginAt: true } });
    const on = rows.filter((r) => r.isActive);
    n.add("/users", "", { label: "Active people", value: on.length, hint: `${rows.length - on.length} switched off`, tone: "g" });
    n.add("/users", "", { label: "Signed in this week", value: on.filter((r) => r.lastLoginAt && r.lastLoginAt > ago(7)).length, hint: "Last 7 days" });
    n.add("/users", "", { label: "Never signed in", value: on.filter((r) => !r.lastLoginAt).length, hint: "Active, but not used yet", tone: "a" });
    charts.push(bars("Active people by role", tally(on, (r) => ROLE_LABEL[r.role as keyof typeof ROLE_LABEL], 10)));
  }
  if (c.open("/ds/users")) {
    const [requests, log] = await Promise.all([usersService.requests(dsOf(c)), usersService.loginLog(dsOf(c))]);
    const pending = requests.filter((r) => r.status === "Pending");
    const failed = log.filter((l) => !l.ok && l.at > ago(7));
    n.add("/ds/users", "tab=requests", { label: "Access requests", value: pending.length, hint: "Waiting for an answer", tone: "a", todo: "Approve or refuse" });
    n.add("/ds/users", "", { label: "Failed sign-ins", value: failed.length, hint: "Last 7 days", tone: "r" });
    list = {
      title: "Access requests waiting",
      empty: "No one is waiting for access.",
      more: "/ds/users?tab=requests",
      rows: pending.slice(0, 6).map((r) => ({ href: "/ds/users?tab=requests", title: r.name || r.email, note: `Asked on ${dayLabel(dayOf(r.createdAt))}` })),
    };
  }
  return { counters: n.list, charts, list, whole: true };
}

async function admin(c: OverviewContext): Promise<Dash> {
  const n = counters(c);
  const charts: Chart[] = [];
  let list: List | undefined;
  if (c.open("/ds/admin")) {
    const [old, fixes] = await Promise.all([oldData(dsOf(c)), dsDbFor(dsOf(c)).correction.count({ where: { status: "Open" } })]);
    const gaps = old.gaps.filter((g) => g.count > 0);
    n.add("/ds/admin", "", { label: "Corrections asked", value: fixes, hint: "Waiting for a decision", tone: "a", todo: "Decide on each one" });
    n.add("/ds/admin", "", { label: "Gaps in the old data", value: gaps.length, hint: "Kinds of missing details", tone: "a" });
    if (gaps.length) charts.push(bars("Missing in the old data", top(gaps.map((g) => ({ label: g.label, value: g.count, href: g.href })), 9)));
    charts.push(bars("Moved in from the old portal", top(old.moved.map((m) => ({ label: m.label, value: m.value })))));
  }
  if (c.open("/checklists"))
    n.add("/checklists", "", { label: "Checklists", value: await dbFor(c.user).checklistTemplate.count(), hint: "Templates for jobs" });
  if (c.open("/companies"))
    n.add("/companies", "", { label: "Companies", value: await dbFor(c.user).company.count({ where: { isActive: true } }), hint: "Active on the platform" });
  return { counters: n.list, charts, list };
}

/** One dashboard per sub-module, by "module/page" (the keys of lib/modules). */
const DASHES: Record<string, (c: OverviewContext) => Promise<Dash>> = {
  "work/jobs": jobs,
  "work/visits": visits,
  "vehicles/register": register,
  "work/service": service,
  "work/installation": installation,
  "work/pictures": pictures,
  "team/attendance": attendance,
  "tower/health": health,
  "tower/safety": safety,
  "tower/trends": trends,
  "devices/register": deviceRegister,
  "devices/stock": stock,
  "nd/trips": trips,
  "nd/testing": testing,
  "nd/permanent": permanent,
  "nd/chat": chat,
  "nd/sites": sites,
  "billing/billing": billing,
  "billing/reports": reports,
  "settings/activity": activity,
  "settings/users": people,
  "settings/admin": admin,
};
export const DASH_KEYS = Object.keys(DASHES);

export async function dashOf(key: string, c: OverviewContext): Promise<Dash> {
  const build = DASHES[key];
  if (!build) throw new Error(`No dashboard for ${key}.`);
  return build(c);
}
