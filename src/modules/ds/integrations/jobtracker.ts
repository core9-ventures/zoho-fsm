import "server-only";
import { createHash } from "node:crypto";
import ExcelJS from "exceljs";
import { Prisma } from "@prisma/client";
import type { ClientRef } from "@/lib/ds/auth";
import { createDb, systemDb, tenantContext, withAuditNote, type AppDb } from "@/lib/ds/db";
import { newVehicleFleet, ownDevices } from "@/lib/ds/clients";
import { BadRequestError } from "@/lib/ds/errors";
import { recordRow } from "@/modules/ds/importer/legacy-map";
import { planInstallBackfill, type InstallRecord } from "./install-sync";
import { movedOutOf } from "./moved";

/**
 * Job Tracker import (old portal server/lib/jobtracker.js, 10 Dec 2026 update): a "vehicle_job_tracker_export_*.xlsx"
 * becomes service and installation records.
 * - Same rules and record ids as the imports so far (jt- + md5(vehicle|date|type|device|occurrence)), so a row is
 *   never added twice however often the same export is loaded.
 * - Only the companies set for a client are taken (Unilever: "Unilever Trucks", the others on Admin); every other company
 *   is skipped and named in the summary, so an admin can say whose it is.
 * - A visit already on file from another source on the same vehicle and day is marked as a duplicate of the Job
 *   Tracker one (voided + dupOf); nothing is ever deleted.
 */
export const COMPANIES: Record<string, string[]> = { ul: ["Unilever Trucks"] };
/** The Job Tracker company names an admin gave to a client (its settings). */
export const COMPANIES_KEY = "jobtracker_companies";
const namesIn = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

/** The Job Tracker companies whose rows belong to this client. */
export async function companiesOf(db: AppDb, clientKey: string): Promise<string[]> {
  const row = await db.customerSetting.findFirst({ where: { key: COMPANIES_KEY } });
  return [...new Set([...(COMPANIES[clientKey] ?? []), ...namesIn(row?.value)])];
}

/** Gives a Job Tracker company to this client. One company belongs to one client, so a visit is never in two registers. */
export async function addCompany(db: AppDb, client: JobsClient, name: string): Promise<string[]> {
  const mine = await companiesOf(db, client.key);
  if (mine.includes(name)) return mine;
  const others = await systemDb("job-tracker-companies").customer.findMany({
    where: { companyId: client.companyId, id: { not: client.id } },
    select: { name: true, legacyId: true, customerSettings: { where: { key: COMPANIES_KEY }, select: { value: true } } },
  });
  const owner = others.find((o) => [...(COMPANIES[o.legacyId ?? ""] ?? []), ...o.customerSettings.flatMap((s) => namesIn(s.value))].includes(name));
  if (owner) throw new BadRequestError(`"${name}" already belongs to ${owner.name}.`);
  const all = [...mine, name];
  const row = await db.customerSetting.findFirst({ where: { key: COMPANIES_KEY } });
  if (row) await db.customerSetting.update({ where: { id: row.id }, data: { value: all } });
  else await db.customerSetting.create({ data: { companyId: client.companyId, customerId: client.id, key: COMPANIES_KEY, value: all } });
  return all;
}

/** The client an import or sync writes for: its Customer id, ds-job key ("ul") and FSM company. */
export type JobsClient = Pick<ClientRef, "id" | "key" | "companyId">;
const TYPE_MAP: Record<string, [string, string]> = {
  Servicing: ["Service", "Service"],
  "Inspection - Redo": ["Service", "Redo Service"],
  "Inspection - Tempering": ["Service", "Service"],
  "New Installation": ["Installation", "New Installation"],
  "Re-Installation": ["Installation", "Reinstallation"],
  Uninstallation: ["Installation", "Device Removal"],
};
const CITY: Record<string, string> = {
  "Raheem Yar Khan": "Rahim Yar Khan",
  RYK: "Rahim Yar Khan",
  "Fecto Sheikhupura": "Sheikhupura",
};
const NOT_TAMPERING = new Set(["-", "N/A", "NA", "None", "No", "Nil"]);
const SP = "https://core9ai-my.sharepoint.com/";
const LINKS: [string, string][] = [
  ["Before images", "Before Images"],
  ["After images", "After Images"],
  ["Service form", "Service Form"],
  ["Tampering evidence", "Tempering Evidence"],
];

const norm = (s: unknown) =>
  String(s ?? "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
const clean = (x: unknown) => (x == null ? "" : String(x).trim());
const digits = (s: string) => s.replace(/\D/g, "");
const cityNorm = (c: string) => (CITY[c] || c).replace(/\s*MS$/, "");
const pad = (n: number) => String(n).padStart(2, "0");

type Cell = ExcelJS.Cell;
function cellValue(c: Cell): unknown {
  let v: unknown = c.value;
  if (v && typeof v === "object" && !(v instanceof Date)) {
    const o = v as Record<string, unknown>;
    if ("result" in o)
      v = o.result; // formula
    else if ("text" in o)
      v = o.text; // hyperlink
    else if (Array.isArray(o.richText)) v = (o.richText as { text: string }[]).map((t) => t.text).join("");
  }
  return v;
}
function cellLink(c: Cell): string {
  const v = c.value as { hyperlink?: string } | null;
  const t = c.hyperlink || (v && typeof v === "object" && v.hyperlink) || "";
  if (!t) return "";
  return t.startsWith("../") ? SP + t.replace(/^(\.\.\/)+/, "") : t;
}
export function toIsoDate(v: unknown): string {
  if (v instanceof Date) return `${v.getUTCFullYear()}-${pad(v.getUTCMonth() + 1)}-${pad(v.getUTCDate())}`;
  const s = clean(v);
  const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (m) return `${m[3]}-${pad(+m[1])}-${pad(+m[2])}`;
  return s.slice(0, 10);
}

export type ExportRow = { d: Record<string, unknown>; links: Record<string, string> };
export type ParsedExport = { hdr: string[]; rows: ExportRow[] };

/** Reads the first sheet of the export; refuses a file without the Job Tracker's key columns. */
export async function readExport(buf: Buffer): Promise<ParsedExport> {
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(buf as unknown as ArrayBuffer);
  } catch {
    throw new BadRequestError("This file is not an Excel (.xlsx) file.");
  }
  const ws = wb.worksheets[0];
  if (!ws) throw new BadRequestError("The file has no sheet.");
  const hdr: string[] = [];
  ws.getRow(1).eachCell({ includeEmpty: true }, (c, i) => {
    hdr[i - 1] = clean(cellValue(c));
  });
  for (const need of ["Vehicle No.", "Device ID", "Company Name", "Date", "Service Type"])
    if (!hdr.includes(need)) throw new BadRequestError(`This is not a Job Tracker export (no "${need}" column).`);
  const rows: ExportRow[] = [];
  for (let r = 2; r <= ws.rowCount; r++) {
    const row = ws.getRow(r);
    const d: Record<string, unknown> = {};
    const links: Record<string, string> = {};
    hdr.forEach((h, i) => {
      const c = row.getCell(i + 1);
      d[h] = cellValue(c);
      const l = cellLink(c);
      if (l) links[h] = l;
    });
    rows.push({ d, links });
  }
  return { hdr, rows };
}

/** The export's technician column, whatever it is called ("Technician", "Technician Name", "Done By"…). */
export const techHeader = (hdr: string[]) =>
  hdr.find((h) => /^(technician|tech\b|engineer|assigned to|done by|attended by|visited by)/i.test(h.trim())) ?? "";

/** A technician as the staff-names list spells him (raw spelling → canonical name), else tidied as typed. */
export function techName(raw: unknown, staff: Record<string, string>) {
  const t = clean(raw).replace(/\s+/g, " ");
  return staff[t.toLowerCase()] ?? t;
}

export type JtVehicle = { id: string; plate: string; device?: string | null; inRegister?: boolean | null };
export type JtRecord = {
  id: string;
  vid?: string | null;
  date?: string | null;
  module?: string | null;
  src?: string | null;
  voided?: boolean | null;
};
export type JtDoc = Record<string, unknown> & { id: string; plate: string; date: string };

/** The rows to add, and which existing records they duplicate (legacy buildRecords, unchanged rules). */
export function buildRecords(
  parsed: ParsedExport,
  base: { vehicles: JtVehicle[]; records: JtRecord[] },
  client: string,
  /** Staff names: raw spelling (lower case) → canonical name. */
  staff: Record<string, string> = {},
  companies: readonly string[] = COMPANIES[client] ?? [],
) {
  const tech = techHeader(parsed.hdr);
  const V: Record<string, JtVehicle> = {};
  for (const v of base.vehicles) V[v.id] = v;
  const have = new Set(base.records.map((r) => r.id));
  const byVD: Record<string, JtRecord[]> = {};
  for (const r of base.records) (byVD[`${r.vid}|${r.date}`] ??= []).push(r);
  const devToVid: Record<string, string> = {};
  for (const v of base.vehicles) if (v.device && v.inRegister) devToVid[String(v.device)] = v.id;
  const checkCols = parsed.hdr.slice(13, 30);
  const seen: Record<string, number> = {};
  const added: JtDoc[] = [];
  const voids: Record<string, string> = {};
  const skipped: Record<string, number> = {};
  const notInFleet: string[] = [];
  for (const { d, links } of parsed.rows) {
    if (!d["Vehicle No."]) continue;
    const co = clean(d["Company Name"]);
    if (co && !companies.includes(co)) {
      skipped[co] = (skipped[co] ?? 0) + 1;
      continue;
    }
    const date = toIsoDate(d["Date"]);
    const [mod, typ] = TYPE_MAP[clean(d["Service Type"]) || "Servicing"] ?? ["Service", "Service"];
    let vid = norm(d["Vehicle No."]);
    let entered = "";
    const dev = clean(d["Device ID"]);
    if (!V[vid]) {
      // A typo in the plate (same digits) on a register device is matched to that device's vehicle.
      const dv = devToVid[dev];
      if (dv && digits(vid) === digits(dv) && typ !== "Device Removal") {
        entered = clean(d["Vehicle No."]).toUpperCase();
        vid = dv;
      }
    }
    const k = `${vid}|${date}|${typ}|${dev}`;
    seen[k] = (seen[k] ?? 0) + 1;
    const id = `jt-${createHash("md5").update(`${k}|${seen[k]}`).digest("hex").slice(0, 10)}`;
    if (have.has(id)) continue;
    const ln: Record<string, string> = {};
    for (const [a, b] of LINKS) if (links[b]) ln[a] = links[b];
    const checks: Record<string, boolean> = {};
    for (const c of checkCols) checks[c] = clean(d[c]) === "☑";
    const rec: JtDoc = {
      id,
      module: mod,
      type: typ,
      vid,
      plate: entered ? V[vid].plate : clean(d["Vehicle No."]).toUpperCase(),
      enteredAs: entered,
      date,
      location: cityNorm(clean(d["Location"])),
      device: dev,
      deviceModel: clean(d["Device type"]),
      tampering: clean(d["Tempering"])
        .split(",")
        .map((t) => t.trim())
        .filter((t) => t && !NOT_TAMPERING.has(t)),
      po: clean(d["PO Number"]),
      notes: clean(d["Notes"]),
      checks,
      status: "Submitted",
      locked: true,
      src: "Job Tracker",
      techName: tech ? techName(d[tech], staff) : "",
      links: ln,
      evidence: [],
      importedAt: Date.now(),
    };
    for (const o of byVD[`${vid}|${date}`] ?? [])
      if (o.src !== "Job Tracker" && o.module === mod && !o.voided) voids[o.id] = id;
    added.push(rec);
    have.add(id);
    if (!V[vid]) notInFleet.push(rec.plate);
  }
  return { added, voids, skipped, notInFleet: [...new Set(notInFleet)] };
}

export type JobTrackerSummary = {
  added: number;
  duplicatesMarked: number;
  skippedOtherCompanies: Record<string, number>;
  notInFleet: string[];
  from: string | null;
  to: string | null;
  at: string;
  by: string;
  /** Plates added to the fleet because an installation record named them (needs a transporter set by hand). */
  vehiclesAdded?: string[];
};

const json = (v: unknown) => (v == null ? Prisma.JsonNull : (v as Prisma.InputJsonValue));
const iso = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

/** Runs the whole import for one client (db must be that client's context); returns the summary for the admin. */
export async function importJobTracker(
  db: AppDb,
  client: JobsClient,
  buf: Buffer,
  by: string,
): Promise<JobTrackerSummary> {
  const parsed = await readExport(buf);
  const moved = await movedOutOf(client);
  const fields = { code: true, vid: true, date: true, module: true, src: true, voided: true, customerId: true } as const;
  const [ownVehicles, ownRecords, movedRecords] = await Promise.all([
    db.vehicle.findMany({ select: { code: true, plate: true, device: true, inRegister: true } }),
    db.serviceRecord.findMany({ select: fields }),
    systemDb("visits of vehicles moved to another client").serviceRecord.findMany({
      where: { customerId: { in: moved.clients.map((c) => c.id) }, vid: { in: moved.ids } },
      select: fields,
    }),
  ]);
  // A vehicle this client has (again) is its own, also when another client got one with the same number.
  const mine = new Set(ownVehicles.map((v) => v.code));
  const homeOf = (vid: string | null | undefined) => (mine.has(vid ?? "") ? client : moved.homeOf(vid));
  const vehicles = [...ownVehicles, ...moved.vehicles.filter((v) => !mine.has(v.code))];
  const records = [...movedRecords, ...ownRecords];
  const staff = Object.fromEntries(
    (await systemDb("staff-names").staffName.findMany({ where: { companyId: client.companyId } })).map((s) => [s.key.trim().toLowerCase(), s.name]),
  );
  const { added, voids, skipped, notInFleet } = buildRecords(
    parsed,
    {
      vehicles: vehicles.map((v) => ({ id: v.code, plate: v.plate, device: v.device, inRegister: v.inRegister })),
      records: records.map((r) => ({
        id: r.code,
        vid: r.vid,
        date: iso(r.date),
        module: r.module,
        src: r.src,
        voided: r.voided,
      })),
    },
    client.key,
    staff,
    await companiesOf(db, client.key),
  );
  const dates = added.map((r) => r.date).sort();
  const summary: JobTrackerSummary = {
    added: added.length,
    duplicatesMarked: Object.keys(voids).length,
    skippedOtherCompanies: skipped,
    notInFleet,
    from: dates[0] ?? null,
    to: dates.at(-1) ?? null,
    at: new Date().toISOString(),
    by,
  };
  // The client itself, then the clients its moved vehicles are at now.
  const holder = new Map(records.map((r) => [r.code, r.customerId]));
  for (const c of [client, ...moved.clients]) {
    const docs = added.filter((d) => homeOf(d.vid as string).id === c.id);
    const doubles = Object.entries(voids).filter(([code]) => (holder.get(code) ?? client.id) === c.id);
    if (docs.length || doubles.length) await saveRecords(c.id === client.id ? db : createDb(tenantContext(c, null, null)), c, docs, doubles, by);
  }
  summary.vehiclesAdded = await addVehiclesFromInstalls(db, client, by);
  await saveLast(db, client, "jobtracker_last", summary);
  return summary;
}

/** Writes the new records of one client (db must be its context) and marks the visits they repeat as duplicates. */
async function saveRecords(db: AppDb, client: JobsClient, docs: JtDoc[], doubles: [string, string][], by: string) {
  await withAuditNote(
    { action: "Imported the Job Tracker export", label: `${docs.length} record(s)`, byName: by },
    () =>
      db.$withTx(async () => {
        for (const doc of docs) {
          const { _invoiceLegacyId, _sdfAssetId, _evidence, _updatedAt, ...row } = recordRow({
            ...doc,
            importedBy: by,
            _source: "PORTAL",
          });
          void _invoiceLegacyId;
          void _sdfAssetId;
          void _evidence;
          void _updatedAt;
          const data = {
            ...row,
            checks: row.checks as Prisma.InputJsonValue,
            hwCheck: row.hwCheck as Prisma.InputJsonValue,
            links: row.links as Prisma.InputJsonValue,
            extra: row.extra as Prisma.InputJsonValue,
            corrections: row.corrections as Prisma.InputJsonValue,
            gps: json(row.gps),
            sig: json(row.sig),
            media: json(row.media),
            validation: json(row.validation),
            billing: json(row.billing),
            correction: json(row.correction),
          };
          // New by the rules above; the check only guards a second import running at the same moment.
          if (!(await db.serviceRecord.findFirst({ where: { code: row.code }, select: { id: true } })))
            await db.serviceRecord.create({ data: { ...data, companyId: client.companyId, customerId: client.id } });
        }
        for (const [oldCode, newCode] of doubles)
          await db.serviceRecord.updateMany({ where: { code: oldCode }, data: { voided: true, dupOf: newCode } });
        return null;
      }),
  );
}

/**
 * A submitted installation on a plate the fleet does not have adds that vehicle (active) and registers its device as
 * installed on it, so Fleet, Devices and the counters update (see install-sync.ts). Safe to run again.
 */
export async function addVehiclesFromInstalls(db: AppDb, client: JobsClient, by: string) {
  const [recs, vs, ds] = await Promise.all([
    db.serviceRecord.findMany({
      where: {
        module: "Installation",
        type: { in: ["New Installation", "Reinstallation"] },
        status: "Submitted",
        archived: false,
        voided: false,
      },
      select: {
        code: true,
        vid: true,
        plate: true,
        device: true,
        date: true,
        location: true,
        notes: true,
        extra: true,
      },
    }),
    db.vehicle.findMany({ select: { code: true } }),
    db.device.findMany({ select: { deviceId: true, ownership: true, stage: true, vid: true } }),
  ]);
  // Moved to another client in the portal: its billed visits stay here, but the vehicle must not come back.
  const movedAway = await movedOutOf(client);
  const plan = planInstallBackfill(
    recs.map(
      (r): InstallRecord => ({
        code: r.code,
        vid: r.vid,
        plate: r.plate,
        device: r.device,
        date: iso(r.date),
        location: r.location,
        notes: r.notes,
        deviceOwner: ((r.extra ?? {}) as { deviceOwner?: string }).deviceOwner ?? null,
      }),
    ),
    new Set([...vs.map((v) => v.code), ...movedAway.ids]),
    new Map(ds.map((d) => [d.deviceId, { ownership: d.ownership, stage: d.stage, vid: d.vid }])),
    ownDevices(client),
  );
  if (!plan.vehicles.length && !plan.devices.length && !plan.ownerFixes.length && !plan.installs.length) return [];
  await withAuditNote(
    { action: "Added vehicles named by installation records", label: `${plan.vehicles.length} vehicle(s)`, byName: by },
    () =>
      db.$withTx(async () => {
        for (const v of plan.vehicles)
          await db.vehicle.create({
            data: {
              companyId: client.companyId,
              customerId: client.id,
              code: v.code,
              plate: v.plate,
              fleet: newVehicleFleet(client) || null,
              region: v.region,
              city: v.city,
              status: "Active",
              inRegister: true,
              created: true,
              installDate: v.installDate ? new Date(`${v.installDate}T00:00:00Z`) : null,
              source: "PORTAL",
              remarks: `Added from installation record ${v.fromRecord}: set the transporter.`,
            },
          });
        for (const d of plan.devices)
          await db.device.create({
            data: {
              companyId: client.companyId,
              customerId: client.id,
              deviceId: d.serial,
              deviceType: "DriveSense Device",
              // FSM requires imei and simNo: "" when not known.
              imei: "",
              simNo: "",
              stage: "Installed",
              vid: d.vid,
              location: "Installed in vehicle",
              ownership: d.ownership,
              installedOn: d.installedOn,
              source: "PORTAL",
              notes: `Registered from installation record ${d.fromRecord}.`,
            },
          });
        for (const f of plan.ownerFixes)
          await db.device.updateMany({ where: { deviceId: f.serial }, data: { ownership: f.ownership } });
        for (const i of plan.installs)
          await db.device.updateMany({
            where: { deviceId: i.serial },
            data: { stage: "Installed", vid: i.vid, location: "Installed in vehicle" },
          });
        return null;
      }),
  );
  return plan.vehicles.map((v) => v.plate);
}

/** Last import / sync summaries live in the client's settings (old portal: store meta). */
export async function saveLast(db: AppDb, client: Pick<JobsClient, "id" | "companyId">, key: string, value: unknown) {
  const v = value as Prisma.InputJsonValue;
  // The hourly Zoho check and every import record "last run" here. That is bookkeeping, not a change anyone made, so it
  // stays out of the Activity log (the real changes the run made are logged as their own entries).
  await withAuditNote({ skip: true }, async () => {
    const row = await db.customerSetting.findFirst({ where: { key } });
    if (row) await db.customerSetting.update({ where: { id: row.id }, data: { value: v } });
    else await db.customerSetting.create({ data: { companyId: client.companyId, customerId: client.id, key, value: v } });
  });
}
export async function readLast<T>(db: AppDb, key: string): Promise<T | null> {
  return ((await db.customerSetting.findFirst({ where: { key } }))?.value as T | undefined) ?? null;
}
