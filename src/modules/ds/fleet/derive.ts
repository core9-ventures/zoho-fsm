/**
 * Everything the portal derives from the stored rows: fleet status, the service cycle (next due, RAG), the quarterly
 * service/redo role, tampering cases, and devices that became "Installed" through a submitted job.
 *
 * A faithful port of the old portal's `rebuild()` (DriveSense-Portal-UL/app/js/core.js:94-185). It is pure (no
 * database, no clock: `today` is passed in) so it can be unit-tested and compared with the original on the same data
 * (tests/unit/derive-parity.test.ts). Keep the two in step: any intended change in behaviour is listed in
 * DERIVE_CHANGES below and covered by a test.
 *
 * Dates are ISO calendar dates ("YYYY-MM-DD") throughout, as in the old portal.
 */

export const DERIVE_CHANGES = [
  // core.js `addDays` went through local time and toISOString(), so in Pakistan (UTC+5) it landed one day early:
  // "next due" was last service + 89 days. Here it is + 90 days, as SERVICE_INTERVAL says.
  "addDays is calendar-exact (old portal: one day early in UTC+ time zones)",
  // Dec 2026 rules (docs: "DriveSense Field Serve Module", section 3): one service per calendar quarter replaces the
  // rolling 90-day cycle. nextDue / rag / servicedQ / svcNote therefore differ from the old rebuild().
  "service cycle is quarterly: nextDue is the end of the quarter the next service falls in; rag is g = serviced this quarter, a = still to do, r = missed last quarter and not yet done",
  "a vehicle installed during the current quarter is 'new, due from next quarter' (not due, not counted as serviced)",
  "back-camera installs count as a service visit",
  // A reported tampering case is joined to the FIRST field visit on the vehicle on or after the report date (the old
  // rule only looked 7 days either side, so a visit three weeks later left the case "no visit recorded" and Open), and a
  // case with a submitted visit is Closed.
  "tampering case: first visit on or after the report; a submitted visit closes the case",
] as const;

// ---------------------------------------------------------------------------
// Constants (core.js:3-25)
// ---------------------------------------------------------------------------
export const INSTALL_TYPES = ["New Installation", "Reinstallation", "Device Replacement", "Device Removal"];
export const SERVICE_TYPES = ["Service", "Redo Service"];
export const ALL_TYPES = [...INSTALL_TYPES, ...SERVICE_TYPES];
export const REC_STATUS = ["Draft", "Scheduled", "In progress", "Submitted"];
export const STAGES = [
  "Available",
  "Allocated",
  "Installed",
  "Removed",
  "Awaiting Repair",
  "Under Repair",
  "Repaired",
  "Scrap",
];
export const INV_CATS: [string, string[]][] = [
  ["Available", ["Available"]],
  ["Allocated", ["Allocated"]],
  ["Installed", ["Installed"]],
  ["Repair", ["Removed", "Awaiting Repair", "Under Repair"]],
  ["Repaired", ["Repaired"]],
  ["Scrap", ["Scrap"]],
];
export const CAMS = ["DriveSense Device", "Front Camera", "Cabin Camera", "Third Camera", "Fourth Camera"];
export const hwLabel = (k: string) =>
  ({ "Third Camera": "Back camera", "Fourth Camera": "4th camera (testing)" })[k] ?? k;
export const FOURTH_CAM = ["JW-7428", "JW-3633"];
export const CHECKS = [
  "Verify Camera Angles",
  "Memory Card",
  "Sim",
  "Network Connection",
  "GPS Connection",
  "Wire Piping",
  "DSM Wire Check",
  "Power Wire Check",
  "Configuration",
  "Replace DSM",
  "Replace Device",
  "Change Sim",
  "Check Back Camera",
  "Replace Back Camera",
  "Temperature Sensor",
  "Probe",
  "Seal All Connections",
];
export const TAMPER = [
  "DSM Cam",
  "Back Camera Wiring",
  "Main Wiring",
  "Sim",
  "SD Card",
  "GPS",
  "ADAS",
  "Power Wire",
  "Temperature Probe",
];
export const EV_CATS = ["Before", "After", "Delivery challan", "During", "Supporting Documents", "Tampering Evidence"];
/** The three shots every visit needs, named for the phone camera. */
export const REQUIRED_SHOTS = ["Before", "After", "Delivery challan"];
export const REGIONS = ["South", "Central", "South Punjab", "North"];
export const CITY_REGION: Record<string, string> = {
  Karachi: "South",
  Hyderabad: "South",
  Lahore: "Central",
  Sheikhupura: "Central",
  Faisalabad: "Central",
  Multan: "South Punjab",
  "Rahim Yar Khan": "South Punjab",
  Islamabad: "North",
  Tarnol: "North",
};
/**
 * The region a city belongs to. Cities are often typed freely ("Pool Car-Khi Head Office", "Emirates Lahore"), so a known
 * city name (or KHI/LHR/ISB) anywhere in the text is enough.
 */
export function regionFromCity(city?: string | null) {
  const c = String(city ?? "").trim();
  if (!c) return "";
  if (CITY_REGION[c]) return CITY_REGION[c];
  const t = c.toLowerCase();
  const hit = Object.keys(CITY_REGION).find((k) => t.includes(k.toLowerCase()));
  if (hit) return CITY_REGION[hit];
  if (/\bkhi\b/.test(t)) return CITY_REGION.Karachi;
  if (/\b(lhr|lhe)\b/.test(t)) return CITY_REGION.Lahore;
  if (/\b(isb|isl)\b/.test(t)) return CITY_REGION.Islamabad;
  return "";
}
/** Quarterly service status: green = done this quarter, amber = still to do this quarter, red = missed last quarter. */
export const RAG_LABEL = { g: "Serviced", a: "To do", r: "Missed" } as const;
export type Rag = "" | keyof typeof RAG_LABEL;

// ---------------------------------------------------------------------------
// Date helpers (core.js:73-79). All on calendar dates, independent of the server's time zone.
// ---------------------------------------------------------------------------
const toUtc = (d: string) => Date.parse(`${d}T00:00:00Z`);
export const addDays = (d: string, n: number) => new Date(toUtc(d) + n * 864e5).toISOString().slice(0, 10);
export const daysBetween = (a: string, b: string) => Math.round((toUtc(b) - toUtc(a)) / 864e5);
export const quarterOf = (d: string) => {
  const [y, m] = d.split("-").map(Number);
  return `${y}-Q${Math.floor((m - 1) / 3) + 1}`;
};
export const qBounds = (q: string): [string, string] => {
  const [y, n] = q.split("-Q").map(Number);
  const start = `${y}-${String((n - 1) * 3 + 1).padStart(2, "0")}-01`;
  const end = new Date(Date.UTC(y, n * 3, 0)).toISOString().slice(0, 10);
  return [start, end];
};
export const nextQ = (q: string) => {
  const [y, n] = q.split("-Q").map(Number);
  return n === 4 ? `${y + 1}-Q1` : `${y}-Q${n + 1}`;
};
export const prevQ = (q: string, k = 1) => {
  let [y, n] = q.split("-Q").map(Number);
  n -= k;
  while (n < 1) {
    n += 4;
    y--;
  }
  return `${y}-Q${n}`;
};

function groupBy<T>(arr: readonly T[], key: (x: T) => string | null | undefined): Record<string, T[]> {
  const o: Record<string, T[]> = {};
  for (const x of arr) (o[String(key(x))] ??= []).push(x);
  return o;
}

// ---------------------------------------------------------------------------
// Inputs: rows as stored (history and portal rows are one table each in this app)
// ---------------------------------------------------------------------------
export type HwMap = Record<string, boolean | null | undefined>;

export type VehicleIn = {
  id: string; // plate id (Vehicle.code)
  plate: string;
  fleet?: string | null;
  transporter?: string | null;
  region?: string | null;
  city?: string | null;
  status?: string | null;
  hw?: HwMap | null;
  hwSet?: HwMap | null;
  backRedo?: string | null;
  installDate?: string | null;
  inRegister?: boolean | null;
  created?: boolean | null;
  archived?: boolean | null;
  svcExempt?: boolean | null;
  [k: string]: unknown;
};

export type DeviceIn = {
  serial: string;
  type?: string | null;
  stage?: string | null;
  vid?: string | null;
  location?: string | null;
  store?: string | null;
  fromStore?: string | null;
  archived?: boolean | null;
  unconfirmed?: boolean | null;
  [k: string]: unknown;
};

export type RecordIn = {
  id: string; // record code
  type: string;
  vid?: string | null;
  plate?: string | null;
  date?: string | null;
  status?: string | null;
  techName?: string | null;
  device?: string | null;
  newDevice?: string | null;
  newSerial?: string | null;
  tampering?: string[] | null;
  evidence?: unknown[] | null;
  links?: Record<string, string> | null;
  locked?: boolean | null;
  notes?: string | null;
  hwCheck?: Record<string, unknown> | null;
  checks?: Record<string, unknown> | null;
  archived?: boolean | null;
  voided?: boolean | null;
  invoiceId?: string | null;
  billing?: { invoice?: string | null } | null;
  /** Epoch ms; used only to order records on the same date. */
  updatedAt?: number | null;
  /** Added later about the past: it says nothing about where a device is today. */
  history?: boolean;
  [k: string]: unknown;
};

export type TicketIn = {
  id: string;
  date: string;
  status: string;
  plate?: string | null;
  vid?: string | null;
  tampering?: string[] | null;
  kind?: string | null;
  parent?: string | null;
  [k: string]: unknown;
};

export type MoveIn = { serial: string; at: number };

export type DeriveInput = {
  vehicles: VehicleIn[];
  devices: DeviceIn[];
  records: RecordIn[];
  tickets: TicketIn[];
  moves: MoveIn[];
  /** Canonical technician spellings: raw name → name. */
  staffNames?: Record<string, string>;
  /** "YYYY-MM-DD" in the client's time zone. */
  today: string;
  /** Billing views (double-billing flag) are computed only for admins, as in the old portal. */
  withBilling?: boolean;
};

// ---------------------------------------------------------------------------
// Outputs
// ---------------------------------------------------------------------------
export type DerivedRecord = RecordIn & {
  module: "Installation" | "Service";
  tampering: string[];
  evidence: unknown[];
  links: Record<string, string>;
  techRaw?: string | null;
  /** First submitted service visit of the vehicle in its quarter = "Service"; later ones = "Redo". Unset on archived/voided records. */
  svcRole?: "" | "Service" | "Redo";
  caseId?: string;
  /** A second service on the same vehicle already billed on the same invoice. */
  dupQ?: boolean;
};

export type DerivedDevice = DeviceIn & { autoFrom?: string };

export type TamperCase = {
  id: string;
  vid: string | null | undefined;
  plate: string | null | undefined;
  date: string;
  ticket: TicketIn | null;
  rec: DerivedRecord | null;
  followups: TicketIn[];
  kind: string | null | undefined;
  tampering: string[];
  src: "Reported and visited" | "Reported, no visit recorded" | "Found on a field visit";
  status: string;
  photoLinks: number;
  photos: number;
};

export type FleetStatus = "Active" | "Pending Installation" | "Not in register" | "Removed";

export type DerivedVehicle = VehicleIn & {
  /** The client's name, only while looking at all clients. */
  client?: string;
  region: string;
  hw: HwMap;
  profile: string;
  devices: DerivedDevice[];
  inFleet: boolean;
  fleetStatus: FleetStatus;
  installDate: string;
  lastService: string;
  /** End of the quarter the next service falls in ("" when the vehicle is not tracked). */
  nextDue: string;
  /** Due this quarter and has a service visit in it. One number for the dashboard and the Service page. */
  servicedQ: boolean;
  /** Tracked, not exempt and installed before this quarter started. */
  dueQ: boolean;
  /** Installed during this quarter: due from next quarter, not counted as due or billable. */
  newQ: boolean;
  /** Was due last quarter (installed before it started). */
  dueLastQ: boolean;
  /** Had a service visit last quarter. */
  servicedLastQ: boolean;
  svcNote: string;
  rag: Rag;
  open: number;
  tamperCount: number;
  recCount: number;
  evCount: number;
};

export type Derived = ReturnType<typeof derive>;

/** An installation that also fitted a back camera counts as a service visit (billing rule, Dec 2026). */
export function isBackCameraInstall(r: DerivedRecord) {
  const hw = (r.hwCheck ?? {}) as Record<string, unknown>;
  return (
    hw["Third Camera"] === "Replaced" ||
    /back[ -]?cam/i.test(String(r.notes ?? "")) ||
    r.checks?.["Replace Back Camera"] === true
  );
}

/** core.js normRecord(): technician spelling, module from type, submitted = locked. */
function normRecord(r: RecordIn, staff: Record<string, string>): DerivedRecord {
  const out = { ...r } as DerivedRecord;
  if (r.techName) {
    out.techRaw = r.techName;
    out.techName = String(r.techName)
      .split(", ")
      .map((x) => staff[x] ?? x)
      .join(", ");
  }
  out.evidence = r.evidence ?? [];
  out.tampering = r.tampering ?? [];
  out.links = r.links ?? {};
  out.module = INSTALL_TYPES.includes(r.type) ? "Installation" : "Service";
  if (r.status === "Submitted") out.locked = r.locked !== false;
  return out;
}

export function derive(input: DeriveInput) {
  const staff = input.staffNames ?? {};

  // vehicles / devices (copies: derive never mutates its input)
  const vmap: Record<string, DerivedVehicle> = {};
  for (const v of input.vehicles) vmap[v.id] = { ...v, hw: { ...(v.hw ?? {}) } } as DerivedVehicle;
  const dmap: Record<string, DerivedDevice> = {};
  for (const d of input.devices) dmap[d.serial] = { ...d, type: d.type === "DVR" ? "DriveSense Device" : d.type };

  // records: newest first; same date → most recently updated first
  const records = input.records
    .map((r) => normRecord(r, staff))
    .sort((a, b) => (b.date ?? "").localeCompare(a.date ?? "") || (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
  const live = records.filter((r) => !r.archived && !r.voided);

  // One visit per vehicle per quarter counts as that quarter's service, even when it was logged as a redo; any
  // further visits in the same quarter count as redo.
  {
    const g: Record<string, DerivedRecord[]> = {};
    for (const r of live) {
      r.svcRole = "";
      if (r.module !== "Service" || r.status !== "Submitted" || !r.date) continue;
      (g[`${r.vid}|${quarterOf(r.date)}`] ??= []).push(r);
    }
    for (const a of Object.values(g)) {
      a.sort(
        (x, y) =>
          x.date!.localeCompare(y.date!) || Number(x.type === "Redo Service") - Number(y.type === "Redo Service"),
      );
      a.forEach((r, i) => (r.svcRole = i === 0 ? "Service" : "Redo"));
    }
  }
  const rByV = groupBy(live, (r) => r.vid);

  // Tampering cases: one per support report (follow-ups attach to their parent), joined to the field visit on the
  // same vehicle within 7 days; field records that flagged tampering with no ticket are cases too.
  const tickets = input.tickets.map((t) => ({ ...t, tampering: t.tampering ?? [] }));
  const cases: TamperCase[] = [];
  const caseByRec: Record<string, TamperCase> = {};
  const tByNo: Record<string, TamperCase> = {};
  // The visit that answers a report: the first one on or after the report date; failing that, one within a week before
  // it (the technician found the tampering, support logged the ticket later). Each visit answers one case.
  const near = (vid: string, date: string) => {
    const free = (rByV[vid] ?? []).filter((r) => r.date && !caseByRec[r.id]);
    const after = free.filter((r) => r.date! >= date).sort((a, b) => a.date!.localeCompare(b.date!));
    if (after.length) return after;
    return free
      .filter((r) => daysBetween(r.date!, date) <= 7)
      .sort(
        (a, b) =>
          Number(!!b.tampering.length) - Number(!!a.tampering.length) ||
          daysBetween(a.date!, date) - daysBetween(b.date!, date),
      );
  };
  const blank = { tampering: [], src: "Found on a field visit", status: "", photoLinks: 0, photos: 0 } as const;
  for (const t of [...tickets].sort((a, b) => a.date.localeCompare(b.date))) {
    if (t.parent) continue;
    const rec = t.vid ? (near(t.vid, t.date)[0] ?? null) : null;
    const c: TamperCase = {
      ...blank,
      tampering: [],
      id: `case-${t.id}`,
      vid: t.vid,
      plate: t.plate,
      date: t.date,
      ticket: t,
      rec,
      followups: [],
      kind: t.kind,
    };
    if (rec) caseByRec[rec.id] = c;
    tByNo[t.id] = c;
    cases.push(c);
  }
  for (const t of tickets) if (t.parent) tByNo[t.parent]?.followups.push(t);
  for (const r of live) {
    if (r.tampering.length && !caseByRec[r.id]) {
      const c: TamperCase = {
        ...blank,
        tampering: [],
        id: `case-${r.id}`,
        vid: r.vid,
        plate: r.plate,
        date: r.date!,
        ticket: null,
        rec: r,
        followups: [],
        kind: "Incident",
      };
      caseByRec[r.id] = c;
      cases.push(c);
    }
  }
  for (const c of cases) {
    c.tampering = [...new Set([...(c.ticket?.tampering ?? []), ...(c.rec?.tampering ?? [])])];
    c.src =
      c.ticket && c.rec ? "Reported and visited" : c.ticket ? "Reported, no visit recorded" : "Found on a field visit";
    // A submitted visit on the vehicle answers the report, so the case is closed even if Zoho has not caught up.
    c.status = c.rec?.status === "Submitted" ? "Closed" : c.ticket ? c.ticket.status : "Open";
    c.photoLinks = Object.keys(c.rec?.links ?? {}).length;
    c.photos = (c.rec?.evidence ?? []).length;
    if (c.rec) c.rec.caseId = c.id;
  }
  cases.sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""));
  const cByV = groupBy(cases, (c) => c.vid);

  // A device named on a submitted installation (or as the new device on a replacement or redo) leaves inventory by
  // itself: it becomes Installed on that vehicle, unless it was removed or moved later, or the vehicle's latest visit
  // names another device.
  {
    const inst: Record<string, { date: string; vid: string; rec: string }> = {};
    const out: Record<string, string> = {};
    const vLast: Record<string, { date: string; serial: string }> = {};
    const moved: Record<string, number> = {};
    for (const m of input.moves) moved[m.serial] = Math.max(moved[m.serial] ?? 0, m.at ?? 0);
    for (const r of live) {
      if (r.status !== "Submitted" || !r.date || r.history) continue;
      const nd =
        r.newDevice || (r.type === "New Installation" || r.type === "Reinstallation" ? r.newSerial || r.device : "");
      if (nd && (!inst[nd] || inst[nd].date < r.date)) inst[nd] = { date: r.date, vid: r.vid!, rec: r.id };
      if ((r.type === "Device Removal" || r.type === "Device Replacement") && r.device)
        out[r.device] = out[r.device] > r.date ? out[r.device] : r.date;
      const named = r.newDevice || r.newSerial || r.device;
      if (named && r.vid && (!vLast[r.vid] || vLast[r.vid].date <= r.date))
        vLast[r.vid] = { date: r.date, serial: named };
    }
    for (const [sn, x] of Object.entries(inst)) {
      const d = dmap[sn];
      if (!d || !["Available", "Allocated", "Repaired"].includes(d.stage ?? "")) continue;
      if (out[sn] && out[sn] >= x.date) continue;
      if (moved[sn] && moved[sn] > Date.parse(`${x.date}T23:59:59`)) continue;
      const v = vmap[x.vid];
      if (!v || v.archived) continue;
      if (vLast[x.vid] && vLast[x.vid].serial !== sn) continue;
      Object.assign(d, { stage: "Installed", vid: x.vid, location: "Installed in vehicle", autoFrom: x.rec });
    }
  }
  for (const d of Object.values(dmap)) {
    if (d.stage === "Installed" && d.store) {
      d.fromStore = d.store;
      d.store = "";
    }
  }
  const devByV: Record<string, DerivedDevice[]> = {};
  for (const d of Object.values(dmap))
    if (d.stage === "Installed" && d.vid && !d.archived) (devByV[d.vid] ??= []).push(d);

  // per vehicle: fleet status, quarterly service status, counters
  const t = input.today;
  const cq = quarterOf(t);
  const [qs, qe] = qBounds(cq);
  const pq = prevQ(cq);
  const [pqs, pqe] = qBounds(pq);
  const [, nqe] = qBounds(nextQ(cq));
  const profiles: Record<string, string[]> = {};
  for (const v of Object.values(vmap)) {
    v.region = v.region || regionFromCity(v.city);
    v.hw = { ...(v.hw ?? {}) };
    if (v.hw["DriveSense Device"] == null) v.hw["DriveSense Device"] = true;
    if (v.hw["Front Camera"] == null) v.hw["Front Camera"] = true;
    if (v.hw["Cabin Camera"] == null) v.hw["Cabin Camera"] = true;
    // every NLC truck has a back camera
    if (/NLC/i.test(v.transporter ?? "") && v.hwSet?.["Third Camera"] == null) v.hw["Third Camera"] = true;
    if (FOURTH_CAM.includes(v.plate) && v.hwSet?.["Fourth Camera"] == null) v.hw["Fourth Camera"] = true;
    v.profile = ["DSM", v.hw["Third Camera"] && "back camera", v.hw["Fourth Camera"] && "4th camera (testing)"]
      .filter(Boolean)
      .join(" + ");
    const rs = rByV[v.id] ?? [];
    v.devices = devByV[v.id] ?? [];
    profiles[v.profile] = CAMS.filter((h) => v.hw[h]);
    v.inFleet =
      !v.archived &&
      !!(v.inRegister || v.created) &&
      v.status !== "Permanently Uninstalled" &&
      v.status !== "Not in device register";
    v.fleetStatus = v.inFleet
      ? v.devices.length
        ? "Active"
        : "Pending Installation"
      : v.status === "Not in device register" && !v.archived
        ? "Not in register"
        : "Removed";
    const ins = rs.filter(
      (r) =>
        r.module === "Installation" &&
        r.status === "Submitted" &&
        // Old work typed in later is history only: it never moves the install date or a service.
        !r.history &&
        (r.type === "New Installation" || r.type === "Reinstallation"),
    );
    v.installDate = v.installDate || (ins.length ? (ins[ins.length - 1].date ?? "") : "");
    const svc = rs.filter((r) => r.module === "Service" && r.status === "Submitted");
    v.lastService = svc[0]?.date ?? "";
    const tracked = v.fleetStatus === "Active";
    // Visits that count as a service: service records, and installs that added a back camera.
    const visitDates = [...svc, ...ins.filter(isBackCameraInstall)].map((r) => r.date ?? "").filter(Boolean);
    const visitedIn = (a: string, b: string) => visitDates.some((d) => d >= a && d <= b);
    v.newQ = tracked && !v.svcExempt && !!v.installDate && v.installDate >= qs;
    v.dueQ = tracked && !v.svcExempt && !v.newQ;
    v.dueLastQ = tracked && !v.svcExempt && !(v.installDate && v.installDate >= pqs);
    v.servicedQ = v.dueQ && visitedIn(qs, qe);
    v.servicedLastQ = v.dueLastQ && visitedIn(pqs, pqe);
    v.nextDue = tracked && !v.svcExempt ? (v.servicedQ || v.newQ ? nqe : qe) : "";
    v.svcNote = tracked
      ? v.newQ
        ? "New, due from next quarter"
        : ""
      : v.fleetStatus === "Pending Installation"
        ? "Not tracked until a device is installed"
        : "Not tracked: vehicle is not in the active fleet ";
    v.rag = !v.dueQ ? "" : v.servicedQ ? "g" : v.dueLastQ && !v.servicedLastQ ? "r" : "a";
    v.open = rs.filter((r) => r.status !== "Submitted").length;
    v.tamperCount = (cByV[v.id] ?? []).length;
    v.recCount = rs.length;
    v.evCount = rs.reduce((a, r) => a + r.evidence.length, 0);
  }

  // second billable service on the same vehicle in the same calendar quarter (admins only)
  if (input.withBilling) {
    const seenQ: Record<string, number> = {};
    for (const r of [...live].reverse()) {
      if (r.module !== "Service" || r.status !== "Submitted" || !r.date) continue;
      const b = r.billing?.invoice || r.invoiceId;
      const k = `${r.vid}|${b || `u:${quarterOf(r.date)}`}`;
      r.dupQ = !!(b && seenQ[k]);
      seenQ[k] = (seenQ[k] ?? 0) + 1;
    }
  }

  const byPlate = (a: { plate: string }, b: { plate: string }) => a.plate.localeCompare(b.plate);
  return {
    vehicles: Object.values(vmap)
      .filter((v) => !v.archived)
      .sort(byPlate),
    archivedVehicles: Object.values(vmap)
      .filter((v) => v.archived)
      .sort(byPlate),
    vmap,
    devices: Object.values(dmap)
      .filter((d) => !d.archived && !d.unconfirmed)
      .sort((a, b) => a.serial.localeCompare(b.serial)),
    devHist: Object.values(dmap).filter((d) => !d.archived && d.unconfirmed),
    dmap,
    records,
    live,
    rByV,
    rByVAll: groupBy(
      records.filter((r) => !r.voided),
      (r) => r.vid,
    ),
    tickets,
    tByV: groupBy(tickets, (t) => t.vid),
    cases: cases.filter((c) => !vmap[c.vid ?? ""]?.archived),
    casesAll: cases,
    cByV,
    profiles,
    currentQuarter: quarterOf(t),
    quarterStart: qs,
  };
}

/** Vehicles in the active fleet within a transporter scope (old portal: fVehicles + inTF). */
export function inScope(transporter: string | null | undefined, scope: readonly string[]) {
  return scope.length === 0 || scope.includes(transporter || "(none)");
}
