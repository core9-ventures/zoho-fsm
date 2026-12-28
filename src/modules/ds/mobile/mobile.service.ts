import "server-only";
import { dbFor, requirePage, type CurrentUser } from "@/lib/ds/auth";
import { tickOf } from "@/lib/ds/client-access";
import { clientTag } from "@/lib/ds/clients";
import { systemDb } from "@/lib/ds/db";
import { NotFoundError } from "@/lib/ds/errors";
import { getLayout } from "@/lib/ds/layout-settings";
import { can, canManageUsers, canSeeBilling, canWriteRecords, fieldHidden } from "@/lib/ds/permissions";
import { ROLE_LABEL } from "@/lib/ds/roles";
import { formatIn } from "@/lib/ds/tz";
import { dsMenu } from "@/lib/ds/shell";
import { toActivity } from "@/modules/ds/audit";
import { BILLING_ACTS, billingPack, qLabel, type BillingAct } from "@/modules/ds/dnotes";
import { dashboardContext, loadFleet, vehicleLife, type DerivedVehicle } from "@/modules/ds/fleet";
import { addDays, INV_CATS, STAGES } from "@/modules/ds/fleet/derive";
import { buildReport, REPORTS, type ReportKey } from "@/modules/ds/reports";
import { usersService, withinReach } from "@/modules/ds/users";

/**
 * The DriveSense screens of the phone app (Office › DriveSense). Each answer is the same numbers and lists as the web
 * page of the same name (it reuses loadFleet, dashboardContext, billingPack, buildReport, usersService), cut down to
 * what a phone shows. Links (`to`) are the phone's own routes, which use the web's paths and filters.
 */

/** The pages of the phone's DriveSense menu, in menu order. */
export const PHONE_PAGES = ["dashboard", "fleet", "devices", "inventory", "service", "invoicing", "reports", "activity", "users"];

/** Throws unless this person may open the page (the client's layout and their own hidden pages, as on the web). */
export async function requirePhonePage(user: CurrentUser, page: string) {
  const layout = await getLayout(dbFor(user));
  requirePage(user, page, layout._hidden ?? []);
}

export type Paged<T> = { items: T[]; totalCount: number; page: number; pageSize: number };

function paginate<T>(rows: T[], q: { page?: string | null; pageSize?: string | null }): Paged<T> {
  const page = Math.max(1, Number(q.page) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(q.pageSize) || 20));
  return { items: rows.slice((page - 1) * pageSize, page * pageSize), totalCount: rows.length, page, pageSize };
}

const norm = (s: string | null | undefined) => (s ?? "").trim().toLowerCase();
const list = (s: string | null | undefined) => (s ? s.split(",").map((x) => x.trim()).filter(Boolean) : []);
type Q = URLSearchParams;

// ---------------------------------------------------------------------------------------------------------------------
// Who, which client and fleets, which pages
// ---------------------------------------------------------------------------------------------------------------------

export async function me(user: CurrentUser) {
  const { nav } = await dsMenu(user);
  const keys = new Set(nav.map((n) => n.key));
  const tick = (value: string) => tickOf(user.client, user.clients, value);
  return {
    name: user.fullName,
    role: ROLE_LABEL[user.role],
    core9: user.core9,
    clients: user.clients.map((c) => ({ id: c.id, key: c.key, name: c.name })),
    client: { id: user.client.id, name: user.client.name, tag: clientTag(user.client) },
    fleets: user.fleetTree.flatMap((c) =>
      c.types.map((t) => ({
        label: t.label,
        value: tick(t.value),
        fleets: t.fleets.map((f) => ({ label: f.label, value: tick(f.value) })),
      })),
    ),
    picked: user.viewFleets.map(tick),
    pages: PHONE_PAGES.filter((p) => keys.has(p)),
    can: {
      write: canWriteRecords(user),
      export: can(user, "export"),
      billing: canSeeBilling(user),
      users: canManageUsers(user),
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Dashboard
// ---------------------------------------------------------------------------------------------------------------------

type Tone = "" | "g" | "a" | "r";
export type PhoneTile = { key: string; label: string; value: string | number; hint: string; to: string | null; tone: Tone };

export async function dashboard(user: CurrentUser) {
  const fleet = await loadFleet(user);
  const c = dashboardContext(fleet);
  const hidden = new Set(user.hiddenWidgets);
  const svcTracked = fleet.records.some((r) => r.module === "Service");
  const monthLabel = new Date(`${c.month}-01T00:00:00Z`).toLocaleDateString("en-GB", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
  const tiles: (PhoneTile & { svc?: boolean })[] = [
    { key: "k_active", label: "Active fleet", value: c.active, hint: "Device installed and live", to: "/ds/fleet?status=Active", tone: "g" },
    {
      key: "k_svcq",
      svc: true,
      label: "Serviced this quarter",
      value: `${c.servicedQ} of ${c.requiringService}`,
      hint: `${c.completionPct}% done · ${c.notYetServiced} still to do · ${c.newThisQuarter} new`,
      to: "/ds/service?tab=cycle&done=yes",
      tone: "",
    },
    {
      key: "k_notyet",
      svc: true,
      label: "Not yet serviced",
      value: c.notYetServiced,
      hint: "Due this quarter, no visit yet",
      to: "/ds/service?tab=cycle&done=no",
      tone: c.notYetServiced ? "a" : "g",
    },
    {
      key: "k_redoq",
      svc: true,
      label: "Redo visits this quarter",
      value: c.redoThisQuarter,
      hint: "Extra visits after a vehicle's first of the quarter",
      to: "/ds/service?tab=visits&role=Redo",
      tone: "",
    },
    {
      key: "k_overdue",
      svc: true,
      label: "Missed last quarter",
      value: c.missed.length,
      hint: `Still not done · ${c.missedLastQ} had no visit last quarter`,
      to: "/ds/service?tab=cycle&rag=r",
      tone: c.missed.length ? "r" : "g",
    },
    {
      key: "k_installed",
      label: "Installed devices",
      value: c.installedDevices,
      hint: `${c.installedDevices - c.installedCore9} ${clientTag(user.client)} · ${c.installedCore9} Core9`,
      to: "/ds/devices?stage=Installed",
      tone: "",
    },
    {
      key: "k_total",
      label: "Total fleet",
      value: c.totalFleet,
      hint: c.byFleet.map(([k, n]) => `${n} ${k}`).join(" · ") || "Vehicles in the fleet",
      to: "/ds/fleet",
      tone: "",
    },
    {
      key: "k_pending",
      label: "Waiting for a device",
      value: c.pending,
      hint: "In the fleet, no device installed yet",
      to: "/ds/fleet?status=Pending Installation",
      tone: c.pending ? "a" : "",
    },
    {
      key: "k_outside",
      label: "Missing from the device list",
      value: c.outside,
      hint: "Serviced, but not on the device list",
      to: "/ds/fleet?status=Not in register",
      tone: c.outside ? "a" : "",
    },
    {
      key: "k_coiling",
      label: "Back camera wire coiling pending",
      value: c.coiling.total - c.coiling.done,
      hint: `${c.coiling.done} of ${c.coiling.total} vehicles with a back camera done`,
      to: null,
      tone: c.coiling.total - c.coiling.done ? "a" : "g",
    },
    {
      key: "k_stock",
      label: "Devices in inventory",
      value: c.stock,
      hint: c.stockByStore.map(([k, n]) => `${n} ${k}`).join(" · ") || "No stock recorded",
      to: "/ds/devices?stage=Available,Allocated,Repaired",
      tone: "",
    },
    { key: "k_avail", label: "Devices ready to install", value: c.available, hint: "Available in store now", to: "/ds/devices?stage=Available", tone: c.available < 5 ? "a" : "" },
    { key: "k_repair", label: "Devices under repair", value: c.underRepair, hint: "With the repair vendor", to: "/ds/devices?stage=Under Repair", tone: "" },
    {
      key: "k_await",
      label: "Devices awaiting repair",
      value: c.awaitingRepair,
      hint: "Taken out of vehicles, not yet with the vendor",
      to: "/ds/devices?stage=Awaiting Repair,Removed",
      tone: "a",
    },
    { key: "k_instm", label: "New installations this month", value: c.installsThisMonth, hint: monthLabel, to: null, tone: "" },
    {
      key: "k_tamper",
      label: "Tampering cases",
      value: c.tamper.total,
      hint: `${c.tamper.reported} reported · ${c.tamper.found} found on visits · ${c.tamper.open} open`,
      to: fieldHidden(user, "tamper") ? null : "/ds/service?tab=tampering",
      tone: c.tamper.total ? "r" : "",
    },
    { key: "k_backlog", label: "Installation backlog", value: c.backlog, hint: `${c.pending} vehicles awaiting a device`, to: null, tone: "" },
  ];
  const shown: PhoneTile[] = tiles
    .filter((t) => !hidden.has(t.key) && (svcTracked || !t.svc))
    .map((t) => ({ key: t.key, label: t.label, value: t.value, hint: t.hint, to: t.to, tone: t.tone }));
  const MAIN = ["k_active", "k_svcq", "k_notyet", "k_redoq", "k_overdue", "k_installed"];
  return {
    quarter: c.quarter.replace("-", " "),
    main: shown.filter((t) => MAIN.includes(t.key)),
    more: shown.filter((t) => !MAIN.includes(t.key)),
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Fleet and one vehicle
// ---------------------------------------------------------------------------------------------------------------------

const vehicleRow = (v: DerivedVehicle, hideDevice: boolean) => ({
  code: v.id,
  plate: v.plate,
  client: v.client ?? null,
  fleet: v.fleet ?? null,
  transporter: v.transporter ?? null,
  region: v.region || null,
  city: v.city ?? null,
  fleetStatus: v.fleetStatus,
  rag: v.rag,
  lastService: v.lastService || null,
  nextDue: v.nextDue || null,
  devices: hideDevice ? [] : v.devices.filter((d) => d.stage === "Installed").map((d) => d.serial),
  tamperCount: v.tamperCount,
});

export async function fleetList(user: CurrentUser, q: Q) {
  const fleet = await loadFleet(user);
  const status = q.get("status") ?? "";
  const inT = (v: DerivedVehicle) => !fleet.scope.length || fleet.scope.includes(v.transporter || "(none)");
  // Vehicles outside the register and removed ones are not in the fleet list: they open on their own.
  const src =
    status === "Not in register" || status === "Removed"
      ? fleet.vehicles.filter((v) => v.fleetStatus === status && inT(v))
      : fleet.fVehicles;
  const s = norm(q.get("search"));
  const types = list(q.get("fleet"));
  const rows = src.filter(
    (v) =>
      (!status || v.fleetStatus === status) &&
      (!q.get("rag") || v.rag === q.get("rag")) &&
      (!q.get("region") || v.region === q.get("region")) &&
      (!types.length || types.includes(v.fleet ?? "")) &&
      (!s ||
        `${v.plate} ${v.id} ${v.transporter ?? ""} ${v.city ?? ""} ${v.devices.map((d) => d.serial).join(" ")}`
          .toLowerCase()
          .includes(s)),
  );
  const hideDevice = fieldHidden(user, "device");
  const page = paginate(rows, { page: q.get("page"), pageSize: q.get("pageSize") });
  return {
    ...page,
    items: page.items.map((v) => vehicleRow(v, hideDevice)),
    regions: [...new Set(fleet.fVehicles.map((v) => v.region).filter(Boolean))].sort(),
    fleetTypes: [...new Set(fleet.fVehicles.map((v) => v.fleet ?? "").filter(Boolean))].sort(),
  };
}

export async function vehicle(user: CurrentUser, code: string) {
  const fleet = await loadFleet(user);
  const v = fleet.vmap[code];
  if (!v || !fleet.vOk(code)) throw new NotFoundError("Vehicle", code);
  const hideDevice = fieldHidden(user, "device");
  const life = await vehicleLife(user, fleet, code, false);
  return {
    ...vehicleRow(v, hideDevice),
    installDate: v.installDate || null,
    svcNote: v.svcNote || null,
    profile: v.profile || null,
    archived: !!v.archived,
    hardware: Object.entries(v.hw ?? {}).map(([name, on]) => ({ name, on: on === true ? true : on === false ? false : null })),
    deviceList: hideDevice
      ? []
      : v.devices.map((d) => ({ serial: d.serial, type: d.type ?? null, stage: d.stage ?? null })),
    events: life.slice(0, 60).map((e) => ({ date: e.date, kind: e.kind, title: e.title, tags: e.tags, note: e.note })),
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Devices and inventory
// ---------------------------------------------------------------------------------------------------------------------

export async function deviceList(user: CurrentUser, q: Q) {
  const fleet = await loadFleet(user);
  const stages = list(q.get("stage"));
  const s = norm(q.get("search"));
  const type = q.get("type") ?? "";
  const plateOf = (vid?: string | null) => (vid ? (fleet.vmap[vid]?.plate ?? vid) : null);
  const rows = fleet.fDevices.filter(
    (d) =>
      (!stages.length || stages.includes(d.stage ?? "")) &&
      (!type || d.type === type) &&
      (!s || `${d.serial} ${plateOf(d.vid) ?? ""} ${d.store ?? ""} ${d.location ?? ""}`.toLowerCase().includes(s)),
  );
  const page = paginate(rows, { page: q.get("page"), pageSize: q.get("pageSize") });
  return {
    ...page,
    items: page.items.map((d) => ({
      serial: d.serial,
      type: d.type ?? null,
      stage: d.stage ?? null,
      plate: plateOf(d.vid),
      vid: d.vid ?? null,
      place: d.store || d.location || null,
      client: fleet.many ? (fleet.deviceClient.get(d.serial) ?? null) : null,
    })),
    types: [...new Set(fleet.fDevices.map((d) => d.type ?? "").filter(Boolean))].sort(),
    stages: STAGES,
  };
}

export async function device(user: CurrentUser, serial: string) {
  const fleet = await loadFleet(user);
  const d = fleet.fDevices.find((x) => x.serial === serial);
  if (!d) throw new NotFoundError("Device", serial);
  const moves = await dbFor(user).deviceMove.findMany({
    where: { serial },
    orderBy: { at: "desc" },
    take: 50,
    select: { id: true, at: true, byName: true, from: true, to: true, vid: true, reason: true, vendor: true, location: true },
  });
  const tz = user.client.timeZone;
  const plateOf = (vid?: string | null) => (vid ? (fleet.vmap[vid]?.plate ?? vid) : null);
  return {
    serial: d.serial,
    type: d.type ?? null,
    stage: d.stage ?? null,
    plate: plateOf(d.vid),
    vid: d.vid ?? null,
    store: d.store ?? null,
    location: d.location ?? null,
    ownership: typeof d.ownership === "string" ? d.ownership : null,
    moves: moves.map((m) => ({
      id: m.id,
      at: formatIn(m.at, tz, "yyyy-MM-dd HH:mm"),
      by: m.byName,
      from: m.from,
      to: m.to,
      plate: plateOf(m.vid),
      reason: m.reason,
      vendor: m.vendor,
      location: m.location,
    })),
  };
}

export async function inventory(user: CurrentUser) {
  const fleet = await loadFleet(user);
  const ds = fleet.fDevices;
  const types = [...new Set(ds.map((d) => d.type || "Other"))].sort();
  const cats = INV_CATS.map(([label, stages]) => {
    const inCat = ds.filter((d) => stages.includes(d.stage ?? ""));
    return {
      label,
      count: inCat.length,
      to: `/ds/devices?stage=${stages.join(",")}`,
      byType: types
        .map((t) => ({ type: t, count: inCat.filter((d) => (d.type || "Other") === t).length }))
        .filter((x) => x.count > 0),
    };
  });
  const stock = ds.filter((d) => ["Available", "Allocated", "Repaired"].includes(d.stage ?? ""));
  const stores = new Map<string, number>();
  for (const d of stock) stores.set(d.store || "No store", (stores.get(d.store || "No store") ?? 0) + 1);
  return {
    total: ds.length,
    cats,
    stores: [...stores].sort((a, b) => b[1] - a[1]).map(([store, count]) => ({ store, count })),
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Service: the quarter's cycle, the visits, tampering cases
// ---------------------------------------------------------------------------------------------------------------------

export async function serviceSummary(user: CurrentUser) {
  const fleet = await loadFleet(user);
  const c = dashboardContext(fleet);
  return {
    quarter: c.quarter.replace("-", " "),
    due: c.requiringService,
    serviced: c.servicedQ,
    toDo: c.notYetServiced,
    missed: c.missed.length,
    completionPct: c.completionPct,
    redo: c.redoThisQuarter,
    cases: fieldHidden(user, "tamper") ? null : fleet.fCases.length,
  };
}

export async function serviceVehicles(user: CurrentUser, q: Q) {
  const fleet = await loadFleet(user);
  const c = dashboardContext(fleet);
  const due = [...c.serviced, ...c.toDo, ...c.missed];
  const done = q.get("done");
  const s = norm(q.get("search"));
  const rows = due
    .filter(
      (v) =>
        (!q.get("rag") || v.rag === q.get("rag")) &&
        (done !== "yes" || v.servicedQ) &&
        (done !== "no" || !v.servicedQ) &&
        (!s || `${v.plate} ${v.transporter ?? ""}`.toLowerCase().includes(s)),
    )
    .sort((a, b) => a.plate.localeCompare(b.plate));
  const hideDevice = fieldHidden(user, "device");
  const page = paginate(rows, { page: q.get("page"), pageSize: q.get("pageSize") });
  return { ...page, items: page.items.map((v) => ({ ...vehicleRow(v, hideDevice), svcNote: v.svcNote || null })) };
}

export async function serviceVisits(user: CurrentUser, q: Q) {
  const fleet = await loadFleet(user);
  const role = q.get("role") ?? "";
  const s = norm(q.get("search"));
  const rows = fleet.fRecords
    .filter(
      (r) =>
        r.module === "Service" &&
        (!role || r.svcRole === role) &&
        (!s || `${r.plate ?? ""} ${r.id} ${r.techName ?? ""}`.toLowerCase().includes(s)),
    )
    .sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""));
  const page = paginate(rows, { page: q.get("page"), pageSize: q.get("pageSize") });
  return {
    ...page,
    items: page.items.map((r) => ({
      code: r.id,
      vid: r.vid ?? null,
      plate: r.plate ?? null,
      date: r.date ?? null,
      type: r.type,
      status: r.status ?? null,
      tech: r.techName ?? null,
      role: r.svcRole || null,
      tampering: r.tampering,
      photos: r.evidence.length,
    })),
  };
}

export async function serviceCases(user: CurrentUser, q: Q) {
  if (fieldHidden(user, "tamper")) return paginate([], {});
  const fleet = await loadFleet(user);
  const s = norm(q.get("search"));
  const status = q.get("status") ?? "";
  const rows = fleet.fCases
    .filter((c) => (!status || c.status === status) && (!s || `${c.plate ?? ""} ${c.id}`.toLowerCase().includes(s)))
    .sort((a, b) => b.date.localeCompare(a.date));
  const page = paginate(rows, { page: q.get("page"), pageSize: q.get("pageSize") });
  return {
    ...page,
    items: page.items.map((c) => ({
      id: c.id,
      vid: c.vid ?? null,
      plate: c.plate ?? null,
      date: c.date,
      source: c.src,
      status: c.status,
      tampering: c.tampering,
      photos: c.photos,
    })),
    statuses: [...new Set(fleet.fCases.map((c) => c.status))].sort(),
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Activity log
// ---------------------------------------------------------------------------------------------------------------------

export const ACTIVITY_AREAS = ["Vehicle", "Device", "Record", "Import", "Config", "Transporter", "Dataset", "Invoice", "Correction"];

export async function activity(user: CurrentUser, q: Q) {
  const tz = user.client.timeZone;
  const rows = await dbFor(user).auditLog.findMany({
    where: { NOT: { entityType: "ClientSetting", after: { path: ["key"], string_ends_with: "_last" } } },
    orderBy: { createdAt: "desc" },
    take: 3000,
  });
  const ids = [...new Set(rows.map((r) => r.userId).filter((x): x is string => !!x))];
  const people = ids.length
    ? await systemDb("activity-names").user.findMany({ where: { id: { in: ids } }, select: { id: true, fullName: true } })
    : [];
  const names = new Map(people.map((p) => [p.id, p.fullName]));
  const all = rows.map((r) => toActivity(r, names)).filter((a) => a.area !== "Session");
  const dayOf = (at: Date) => formatIn(at, tz, "yyyy-MM-dd");
  const today = formatIn(new Date(), tz, "yyyy-MM-dd");
  const weekAgo = addDays(today, -7);
  const s = norm(q.get("search"));
  const area = q.get("area") ?? "";
  const filtered = all.filter(
    (a) =>
      (!area || a.area === area) &&
      (!s ||
        `${a.who} ${a.label} ${a.action} ${a.reason} ${a.changes.map((c) => `${c.field} ${c.from} ${c.to}`).join(" ")}`
          .toLowerCase()
          .includes(s)),
  );
  const page = paginate(filtered, { page: q.get("page"), pageSize: q.get("pageSize") });
  return {
    ...page,
    items: page.items.map((a) => ({
      id: a.id,
      at: formatIn(a.at, tz, "yyyy-MM-dd HH:mm"),
      who: a.who,
      area: a.area,
      action: a.action,
      label: a.label,
      reason: a.reason || null,
      changes: a.changes.slice(0, 6),
      moreChanges: Math.max(0, a.changes.length - 6),
    })),
    today: all.filter((a) => dayOf(a.at) === today).length,
    week: all.filter((a) => dayOf(a.at) >= weekAgo).length,
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Invoicing (billing pack)
// ---------------------------------------------------------------------------------------------------------------------

export async function invoicing(user: CurrentUser, q: Q) {
  const act = (q.get("act") ?? "") in BILLING_ACTS ? (q.get("act") as BillingAct) : "services";
  const open = q.get("open") === "1";
  const { quarters, quarter, rows, all } = await billingPack(user, act, q.get("q") ?? undefined, open);
  return {
    acts: Object.entries(BILLING_ACTS).map(([value, label]) => ({ value, label })),
    act,
    quarters: quarters.map((x) => ({ value: x.q, label: qLabel(x.q) })),
    quarter,
    quarterLabel: quarter ? qLabel(quarter) : "",
    total: all.length,
    withChallan: all.filter((r) => r.notes.length).length,
    billed: all.filter((r) => r.billed).length,
    rows: rows.slice(0, 500).map((r) => ({
      key: `${r.activity ?? "Service"}:${r.vid}`,
      vid: r.vid,
      plate: r.plate,
      fleet: r.fleet ?? null,
      transporter: r.transporter ?? null,
      activity: r.activity ?? "Service",
      visits: r.visits,
      device: r.device ?? null,
      challan: r.notes.length > 0,
      billed: r.billed?.at ?? null,
    })),
    shown: rows.length,
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Reports
// ---------------------------------------------------------------------------------------------------------------------

export const reportList = () => REPORTS.map(([key, title]) => ({ key, title }));

export async function report(user: CurrentUser, key: string) {
  if (!REPORTS.some((r) => r[0] === key)) throw new NotFoundError("Report", key);
  const r = await buildReport(user, key as ReportKey);
  return { key, title: r.title, head: r.head, rows: r.rows.slice(0, 300), totalRows: r.rows.length };
}

// ---------------------------------------------------------------------------------------------------------------------
// Users
// ---------------------------------------------------------------------------------------------------------------------

async function personRows(user: CurrentUser) {
  const people = await usersService.list(user);
  const tz = user.client.timeZone;
  const clientName = new Map(user.clients.map((c) => [c.key, c.name]));
  return people.map((p) => ({
    id: p.id,
    name: p.fullName,
    email: p.email,
    role: ROLE_LABEL[p.role],
    roleTitle: p.roleTitle ?? null,
    active: p.isActive,
    mustChangePassword: p.mustChangePassword,
    lastLogin: p.lastLoginAt ? formatIn(p.lastLoginAt, tz, "yyyy-MM-dd HH:mm") : null,
    clients: p.clients.length ? p.clients.map((k) => clientName.get(k) ?? k) : ["All (Core9)"],
    fleets: p.fleets,
    transporters: p.transporters,
    perms: p.perms,
    manageable: withinReach(user, p) && p.id !== user.id,
  }));
}

export async function users(user: CurrentUser, q: Q) {
  const s = norm(q.get("search"));
  const rows = (await personRows(user)).filter(
    (p) => (!s || `${p.name} ${p.email} ${p.role}`.toLowerCase().includes(s)) && (q.get("active") !== "0" || !p.active),
  );
  return paginate(rows, { page: q.get("page"), pageSize: q.get("pageSize") });
}

export async function person(user: CurrentUser, id: string) {
  const p = (await personRows(user)).find((x) => x.id === id);
  if (!p) throw new NotFoundError("User", id);
  return p;
}
