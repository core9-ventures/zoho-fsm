/**
 * Turns the old portal's data into rows for this app's tables. Pure (no database, no files), so it is unit-tested.
 *
 * Sources, merged exactly as the old portal merged them in the browser (core.js rebuild()):
 *   1. History files (app/data/*.json): vehicles, devices, records, lifecycle, tickets, checks.
 *   2. Backup files ("drivesense-portal-backup", in file-name order; a later file wins for the same path): every
 *      live document from the claude.ai / self-hosted portal: record edits, vehicles, devices, moves, audit,
 *      corrections, transporters, settings, finance, invoices, delivery notes, boards, datasets, people.
 * A live document overrides the history row with the same id; vehicle `hw` ticks are merged; historical billing
 * (finance/billing.billingX) is laid over the record before the live document, as in core.js:110.
 *
 * Only one client's data is taken: top-level paths for the first client (Unilever, "ul"), `c/<id>/…` for others.
 */

/* eslint-disable @typescript-eslint/no-explicit-any -- the old portal's documents are untyped JSON */
type Doc = Record<string, any>;

export type Backup = {
  format: "drivesense-portal-backup";
  version?: number;
  at?: string;
  from?: string;
  docs: Record<string, Doc>;
  assets?: Record<string, { type?: string; data: string }>;
};

export type History = {
  vehicles: Doc[];
  devices: Doc[];
  records: Doc[];
  lifecycle: Doc[];
  tickets: Doc[];
  checks?: { checks?: Doc[]; crossClient?: string[] } | Doc[];
};

export const isBackup = (x: unknown): x is Backup =>
  !!x && typeof x === "object" && (x as Backup).format === "drivesense-portal-backup" && !!(x as Backup).docs;

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
/** "YYYY-MM-DD" → Date (UTC midnight, for `date` columns), or null when missing/invalid. */
export function toDate(v: unknown): Date | null {
  if (typeof v !== "string") return null;
  const d = v.slice(0, 10);
  if (!ISO_DATE.test(d)) return null;
  const t = Date.parse(`${d}T00:00:00Z`);
  return Number.isNaN(t) ? null : new Date(t);
}
/** Epoch ms or ISO string → Date. */
export function toTime(v: unknown): Date | null {
  if (typeof v === "number" && Number.isFinite(v) && v > 0) return new Date(v);
  if (typeof v === "string" && v) {
    const t = Date.parse(v.length <= 10 ? `${v}T12:00:00Z` : v);
    return Number.isNaN(t) ? null : new Date(t);
  }
  return null;
}
const str = (v: unknown): string | null => (v == null || v === "" ? null : String(v));
const bool = (v: unknown) => v === true;
const arr = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x) => x != null).map(String) : []);
const obj = (v: unknown): Doc => (v && typeof v === "object" && !Array.isArray(v) ? (v as Doc) : {});

/** Copy the fields not mapped to a column into `extra`, so nothing from the old sources is lost. */
function rest(o: Doc, used: readonly string[]): Doc {
  const out: Doc = {};
  for (const [k, v] of Object.entries(o)) if (!used.includes(k) && v !== undefined) out[k] = v;
  return out;
}

/** Splits the backups' documents per collection for one client. Later backups win for the same path. */
export function collectLiveDocs(backups: Backup[], clientId: string, firstClientId = "ul") {
  const merged: Record<string, Doc> = {};
  for (const b of backups) for (const [p, d] of Object.entries(b.docs)) merged[p] = d;

  const prefix = clientId === firstClientId ? "" : `c/${clientId}/`;
  const GLOBAL = ["portalUsers", "accessRequests", "staffNames"];
  const byCol: Record<string, Record<string, Doc>> = {};
  const personalBoards: { uid: string; id: string; doc: Doc }[] = [];

  for (const [p, d] of Object.entries(merged)) {
    const parts = p.split("/");
    if (GLOBAL.includes(parts[0]) && parts.length === 2) {
      (byCol[parts[0]] ??= {})[parts[1]] = d;
      continue;
    }
    // personal screens: data/users/<uid>/boards/<id>
    if (parts[0] === "data" && parts[1] === "users" && parts[3] === "boards" && parts.length === 5) {
      personalBoards.push({ uid: parts[2], id: parts[4], doc: d });
      continue;
    }
    if (prefix) {
      if (!p.startsWith(prefix)) continue;
    } else if (parts[0] === "c") continue;
    const local = prefix ? p.slice(prefix.length) : p;
    const lp = local.split("/");
    if (lp.length === 2) (byCol[lp[0]] ??= {})[lp[1]] = d;
    else if (lp[0] === "datasets" && lp[2] === "chunks" && lp.length === 4)
      (byCol["datasetChunks"] ??= {})[`${lp[1]}/${lp[3]}`] = d;
  }
  return { byCol, personalBoards };
}

// ---------------------------------------------------------------------------
// Merge: history + live, per entity (core.js:99-113)
// ---------------------------------------------------------------------------
export function mergeVehicles(history: Doc[], live: Record<string, Doc>) {
  const vmap: Record<string, Doc & { _source: "LEGACY" | "PORTAL" }> = {};
  for (const v of history) vmap[v.id] = { ...v, hw: { ...obj(v.hw) }, _source: "LEGACY" };
  for (const [id, o] of Object.entries(live)) {
    const prev = vmap[id] ?? { id, plate: o.plate || id, hw: {}, inRegister: true, created: true, _source: "PORTAL" };
    vmap[id] = { ...prev, ...o, id, hw: { ...obj(prev.hw), ...obj(o.hw) }, _source: prev._source };
  }
  return Object.values(vmap);
}

export function mergeDevices(history: Doc[], live: Record<string, Doc>) {
  const dmap: Record<string, Doc & { _source: "LEGACY" | "PORTAL" }> = {};
  for (const d of history) dmap[d.serial] = { ...d, _source: "LEGACY" };
  for (const [id, o] of Object.entries(live)) {
    const sid = o.serial || id;
    const prev = dmap[sid] ?? { serial: sid, created: true, _source: "PORTAL" };
    dmap[sid] = { ...prev, ...o, serial: sid, _source: prev._source };
  }
  return Object.values(dmap);
}

export function mergeRecords(history: Doc[], live: Record<string, Doc>, billingX: Record<string, Doc> = {}) {
  const rmap: Record<string, Doc & { _source: "LEGACY" | "PORTAL" }> = {};
  for (const r of history) rmap[r.id] = { ...r, ...(billingX[r.id] ?? {}), _source: "LEGACY" };
  for (const [id, o] of Object.entries(live)) rmap[id] = { ...(rmap[id] ?? { _source: "PORTAL" }), ...o, id };
  return Object.values(rmap);
}

// ---------------------------------------------------------------------------
// Row builders (one per table). `clientId` is added by the caller.
// ---------------------------------------------------------------------------
const VEHICLE_COLS = [
  "id",
  "plate",
  "fleet",
  "transporter",
  "region",
  "city",
  "vehicleType",
  "make",
  "model",
  "year",
  "sim",
  "device",
  "deviceModel",
  "remarks",
  "status",
  "hw",
  "hwSet",
  "backRedo",
  "installDate",
  "inRegister",
  "created",
  "archived",
  "archivedReason",
  "_source",
  "createdAt",
  "createdBy",
  "updatedAt",
  "updatedBy",
] as const;
export function vehicleRow(v: Doc) {
  return {
    code: String(v.id),
    plate: String(v.plate || v.id),
    fleet: str(v.fleet),
    transporter: str(v.transporter),
    region: str(v.region),
    city: str(v.city),
    vehicleType: str(v.vehicleType),
    make: str(v.make),
    model: str(v.model),
    year: str(v.year),
    sim: str(v.sim),
    device: str(v.device),
    deviceModel: str(v.deviceModel),
    remarks: str(v.remarks),
    status: str(v.status),
    hw: obj(v.hw),
    hwSet: obj(v.hwSet),
    backRedo: str(v.backRedo),
    installDate: toDate(v.installDate),
    inRegister: bool(v.inRegister),
    created: bool(v.created),
    archived: bool(v.archived),
    archivedReason: str(v.archivedReason),
    source: v._source as "LEGACY" | "PORTAL",
    extra: rest(v, VEHICLE_COLS),
  };
}

const DEVICE_COLS = [
  "serial",
  "type",
  "model",
  "ownership",
  "supplier",
  "stage",
  "vid",
  "location",
  "notes",
  "deviceStatus",
  "hw",
  "imei",
  "sim",
  "installedOn",
  "purchaseDate",
  "warrantyUntil",
  "repairVendor",
  "store",
  "fromStore",
  "unconfirmed",
  "archived",
  "_source",
  "createdAt",
  "updatedAt",
  "updatedBy",
] as const;
export function deviceRow(d: Doc) {
  return {
    serial: String(d.serial),
    type: str(d.type) ?? "DriveSense Device",
    model: str(d.model),
    ownership: str(d.ownership),
    supplier: str(d.supplier),
    stage: str(d.stage),
    vid: str(d.vid),
    location: str(d.location),
    notes: str(d.notes),
    deviceStatus: str(d.deviceStatus),
    hw: obj(d.hw),
    imei: str(d.imei),
    sim: str(d.sim),
    installedOn: str(d.installedOn),
    purchaseDate: toDate(d.purchaseDate),
    warrantyUntil: toDate(d.warrantyUntil),
    repairVendor: str(d.repairVendor),
    store: str(d.store),
    fromStore: str(d.fromStore),
    unconfirmed: bool(d.unconfirmed),
    archived: bool(d.archived),
    source: d._source as "LEGACY" | "PORTAL",
    extra: rest(d, DEVICE_COLS),
  };
}

const INSTALL_TYPES = ["New Installation", "Reinstallation", "Device Replacement", "Device Removal"];
/** The Job Tracker's own names, used in some clients' history (the same names as jobtracker.ts TYPE_MAP). */
const TYPE_ALIASES: Record<string, string> = {
  "Re-Installation": "Reinstallation",
  Uninstallation: "Device Removal",
};
const RECORD_COLS = [
  "id",
  "module",
  "type",
  "vid",
  "plate",
  "date",
  "time",
  "status",
  "techName",
  "po",
  "device",
  "deviceModel",
  "newDevice",
  "removeTo",
  "leaving",
  "imei",
  "mount",
  "location",
  "tampering",
  "checks",
  "hwCheck",
  "links",
  "gps",
  "sig",
  "media",
  "validation",
  "notes",
  "src",
  "_source",
  "locked",
  "archived",
  "archivedReason",
  "voided",
  "dupOf",
  "needsVerify",
  "draftBy",
  "pastedFrom",
  "chatText",
  "invoiceId",
  "billing",
  "correction",
  "corrections",
  "submittedAt",
  "submittedBy",
  "sdfId",
  "evidence",
  "createdAt",
  "createdBy",
  "updatedAt",
  "updatedBy",
] as const;
export function recordRow(r: Doc) {
  const date = toDate(r.date);
  const type = TYPE_ALIASES[r.type] ?? String(r.type ?? "");
  const extra = rest(r, RECORD_COLS);
  // Keep a date the old data could not parse, so nothing is silently lost.
  if (r.date && !date) extra.rawDate = r.date;
  return {
    code: String(r.id),
    module: INSTALL_TYPES.includes(type) ? "Installation" : "Service",
    type,
    vid: str(r.vid),
    plate: str(r.plate),
    date,
    time: str(r.time),
    status: str(r.status) ?? "Draft",
    techName: str(r.techName),
    po: str(r.po),
    device: str(r.device),
    deviceModel: str(r.deviceModel),
    newDevice: str(r.newDevice) ?? str(r.newSerial),
    removeTo: str(r.removeTo),
    leaving: bool(r.leaving),
    imei: str(r.imei),
    mount: str(r.mount),
    location: str(r.location),
    tampering: arr(r.tampering),
    checks: obj(r.checks),
    hwCheck: obj(r.hwCheck),
    links: obj(r.links),
    gps: r.gps ?? null,
    sig: r.sig ?? null,
    media: r.media ?? null,
    validation: r.validation ?? null,
    notes: str(r.notes),
    src: str(r.src),
    source: r._source as "LEGACY" | "PORTAL",
    // core.js normRecord: a submitted record is locked unless explicitly unlocked
    locked: r.status === "Submitted" ? r.locked !== false : bool(r.locked),
    archived: bool(r.archived),
    archivedReason: str(r.archivedReason),
    voided: bool(r.voided),
    dupOf: str(r.dupOf),
    needsVerify: bool(r.needsVerify),
    draftBy: str(r.draftBy),
    pastedFrom: str(r.pastedFrom),
    chatText: str(r.chatText),
    billing: r.billing ?? null,
    correction: r.correction ?? null,
    corrections: Array.isArray(r.corrections) ? r.corrections : [],
    submittedAt: toTime(r.submittedAt),
    submittedBy: str(r.submittedBy),
    createdBy: str(r.createdBy),
    extra,
    /** Not columns: resolved by the importer once invoices and files are in. */
    _invoiceLegacyId: str(r.invoiceId),
    _sdfAssetId: str(r.sdfId),
    _evidence: Array.isArray(r.evidence) ? (r.evidence as Doc[]) : [],
    _updatedAt: typeof r.updatedAt === "number" ? r.updatedAt : null,
  };
}

export function ticketRow(t: Doc) {
  return {
    code: String(t.id),
    date: toDate(t.date)!,
    closed: toDate(t.closed),
    status: String(t.status ?? ""),
    plate: str(t.plate),
    vid: str(t.vid),
    tampering: arr(t.tampering),
    kind: String(t.kind ?? "Incident"),
    parent: str(t.parent),
  };
}

export function lifecycleRow(e: Doc) {
  return { serial: String(e.serial), date: toDate(e.date)!, event: String(e.event), vid: str(e.vid), src: str(e.src) };
}

export function checkRows(checks: History["checks"]) {
  const list = Array.isArray(checks) ? checks : (checks?.checks ?? []);
  return list.map((c) => ({
    category: String(c.cat ?? ""),
    plate: str(c.plate),
    vid: str(c.vid),
    detail: str(c.detail),
    severity: String(c.sev ?? "Low"),
  }));
}

export function moveRow(id: string, m: Doc) {
  return {
    code: id,
    at: toTime(m.at) ?? new Date(0),
    byName: str(m.by),
    serial: String(m.serial ?? ""),
    from: str(m.from),
    to: str(m.to),
    vid: str(m.vid),
    reason: str(m.reason),
    vendor: str(m.vendor),
    location: str(m.location),
    recordCode: str(m.recId),
    batch: str(m.batch),
    event: str(m.event),
  };
}

export function correctionRow(id: string, c: Doc) {
  return {
    code: id,
    recordCode: String(c.recId ?? ""),
    plate: str(c.plate),
    type: str(c.type),
    reason: String(c.reason ?? ""),
    byName: str(c.by),
    at: toTime(c.at) ?? new Date(0),
    status: str(c.status) ?? "Open",
    decidedBy: str(c.decidedBy),
    decidedAt: toTime(c.decidedAt),
    decision: str(c.decision),
    closedAt: toTime(c.closedAt),
  };
}

export function transporterRow(t: Doc) {
  return {
    name: String(t.name),
    region: str(t.region),
    contact: str(t.contact),
    phone: str(t.phone),
    email: str(t.email),
  };
}

export function auditRow(a: Doc) {
  return {
    entityType: String(a.entity ?? "Unknown"),
    entityId: String(a.entityId ?? ""),
    action: String(a.action ?? ""),
    label: str(a.label),
    reason: str(a.reason),
    changes: Array.isArray(a.changes) ? a.changes : null,
    byName: str(a.email) ?? str(a.by),
    device: str(a.device),
    createdAt: toTime(a.at) ?? new Date(0),
  };
}

/** Live invoices (invoices/{id}) and historical ones (finance/billing.invoices[]), merged as in core.js:176. */
export function invoiceRows(historical: Doc[], live: Record<string, Doc>) {
  const imap: Record<string, Doc & { _historical?: boolean }> = {};
  for (const i of historical) imap[i.id] = { ...i, _historical: true, createdAt: toTime(i.sent)?.getTime() };
  for (const [id, o] of Object.entries(live)) imap[id] = { ...(imap[id] ?? {}), ...o, id };
  return Object.values(imap).map((i) => ({
    legacyId: String(i.id),
    no: String(i.no ?? i.id),
    kind: str(i.kind),
    period: str(i.period),
    scope: str(i.scope),
    subtotal: Number(i.subtotal ?? sumLines(i.lines)),
    tax: Number(i.tax ?? 0),
    total: Number(i.total ?? i.subtotal ?? sumLines(i.lines)),
    currency: str(i.currency) ?? "PKR",
    status: str(i.status) ?? (i._historical ? "Issued" : "Draft"),
    historical: !!i._historical && !live[i.id],
    sent: str(i.sent),
    note: str(i.note),
    archived: bool(i.archived),
    createdBy: str(i.createdBy),
    createdAt: toTime(i.createdAt),
    extra: rest(i, [
      "id",
      "no",
      "kind",
      "period",
      "scope",
      "subtotal",
      "tax",
      "total",
      "currency",
      "status",
      "sent",
      "note",
      "lines",
      "archived",
      "createdBy",
      "createdAt",
      "_historical",
      "pdfId",
    ]),
    _pdfAssetId: str(i.pdfId),
    lines: (Array.isArray(i.lines) ? i.lines : []).map((l: Doc) => ({
      recordCode: str(l.recId),
      date: toDate(l.date),
      plate: str(l.plate),
      transporter: str(l.transporter),
      fleet: str(l.fleet),
      type: str(l.type),
      label: str(l.label),
      qty: Number(l.qty ?? 1),
      rate: Number(l.rate ?? l.amount ?? 0),
      amount: Number(l.amount ?? 0),
    })),
  }));
}
const sumLines = (lines: unknown) =>
  Array.isArray(lines) ? lines.reduce((a: number, l: Doc) => a + Number(l.amount ?? 0), 0) : 0;

export function deliveryNoteRow(id: string, d: Doc) {
  return {
    code: id,
    recordCodes: arr(d.recIds),
    vids: arr(d.vids),
    files: arr(d.files),
    width: typeof d.w === "number" ? d.w : null,
    height: typeof d.h === "number" ? d.h : null,
    kind: str(d.kind) ?? "Delivery note",
    byName: str(d.by),
    createdAt: toTime(d.at),
    _assetId: str(d.assetId),
  };
}

const ROLE_BY_LABEL: Record<string, "SUPER_ADMIN" | "MASTER_ADMIN" | "STANDARD_USER" | "VIEWER"> = {
  "Super Admin": "SUPER_ADMIN",
  "Master Admin": "MASTER_ADMIN",
  "Standard User": "STANDARD_USER",
  Viewer: "VIEWER",
};

/** portalUsers/{key} → User (no password: a Super Admin gives each person a login with Reset password). */
export function userRow(key: string, u: Doc) {
  const hidden = obj(u.hidden);
  return {
    legacyKey: key,
    email: String(u.email ?? "")
      .trim()
      .toLowerCase(),
    fullName: String(u.name || u.email || key),
    role: ROLE_BY_LABEL[u.role] ?? "VIEWER",
    // users.js permsOf: a person's own list (even an empty one) replaces the role defaults
    permsCustom: Array.isArray(u.perms),
    perms: arr(u.perms),
    clients: arr(u.clients),
    transporters: arr(u.transporters),
    hiddenPages: arr(hidden.pages),
    hiddenWidgets: arr(hidden.widgets),
    hiddenFields: arr(hidden.fields),
    note: str(u.note),
    isActive: u.active !== false && !u.removed,
  };
}

/** Which table an old asset id belongs to, from the documents that reference it. */
export function assetOwners(input: {
  records: { code: string; _evidence: Doc[]; _sdfAssetId: string | null }[];
  deliveryNotes: { code: string; _assetId: string | null }[];
  invoices: { legacyId: string; _pdfAssetId: string | null }[];
  brandLogoId?: string | null;
}) {
  const owners = new Map<
    string,
    {
      entityType: string;
      entityCode: string;
      fileName?: string;
      category?: string;
      kind?: string;
      lat?: number;
      lng?: number;
    }
  >();
  for (const r of input.records) {
    for (const e of r._evidence)
      if (e?.id)
        owners.set(String(e.id), {
          entityType: "RECORD",
          entityCode: r.code,
          fileName: e.name,
          category: e.cat,
          kind: e.kind,
          lat: typeof e.lat === "number" ? e.lat : undefined,
          lng: typeof e.lng === "number" ? e.lng : undefined,
        });
    if (r._sdfAssetId) owners.set(r._sdfAssetId, { entityType: "SDF", entityCode: r.code, kind: "doc" });
  }
  for (const d of input.deliveryNotes)
    if (d._assetId) owners.set(d._assetId, { entityType: "DELIVERY_NOTE", entityCode: d.code, kind: "image" });
  for (const i of input.invoices)
    if (i._pdfAssetId) owners.set(i._pdfAssetId, { entityType: "INVOICE", entityCode: i.legacyId, kind: "doc" });
  if (input.brandLogoId) owners.set(input.brandLogoId, { entityType: "BRAND", entityCode: "logo", kind: "image" });
  return owners;
}

export const EXT_BY_TYPE: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/svg+xml": "svg",
  "video/mp4": "mp4",
  "video/webm": "webm",
  "application/pdf": "pdf",
};
