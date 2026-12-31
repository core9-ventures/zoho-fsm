import "server-only";
import { randomUUID } from "node:crypto";
import ExcelJS from "exceljs";
import { dbFor, type CurrentUser } from "@/lib/ds/auth";
import { ownershipOptions } from "@/lib/ds/clients";
import { systemDb, withAuditNote, type AppDb } from "@/lib/ds/db";
import { BadRequestError } from "@/lib/ds/errors";
import { parseCsv } from "@/modules/ds/boards";
import { devicesService } from "@/modules/ds/devices";
import { CAMS, CITY_REGION } from "@/modules/ds/fleet/derive";
import { loadFleet, type Fleet } from "@/modules/ds/fleet";
import { recordsService } from "@/modules/ds/records";
import { checkRows, IMPORT, isPast, type Area } from "./bulk.rules";

const COMMON_HW = ["GPS", "SIM", "SD Card", "Harness"];
const norm = (s: unknown) =>
  String(s ?? "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");

export async function readTable(file: File): Promise<unknown[][]> {
  const buf = Buffer.from(await file.arrayBuffer());
  if (/\.csv$/i.test(file.name)) return parseCsv(buf.toString("utf8"));
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf as unknown as ArrayBuffer);
  const out: unknown[][] = [];
  wb.worksheets[0]?.eachRow((row) =>
    out.push(
      (row.values as unknown[])
        .slice(1)
        .map((v) =>
          v instanceof Date
            ? v.toISOString().slice(0, 10)
            : v && typeof v === "object" && "text" in v
              ? (v as { text: string }).text
              : (v ?? ""),
        ),
    ),
  );
  return out;
}

/** Check a file against what exists (preview: nothing is written). */
export async function preview(user: CurrentUser, area: Area, file: File) {
  const table = await readTable(file);
  if (!table.length) throw new BadRequestError("The file is empty.");
  const fleet = await loadFleet(user);
  const db = dbFor(user);
  const transporters = await db.transporter.findMany({ select: { name: true } });
  const known = {
    vehicles: new Set(Object.keys(fleet.vmap)),
    // Serials are unique per company: FSM's own stock and other clients count too.
    devices: new Set([
      ...Object.keys(fleet.dmap),
      ...(
        await systemDb("ds-bulk-serials", user.id).device.findMany({
          where: { companyId: user.client.companyId },
          select: { deviceId: true },
        })
      ).map((d) => d.deviceId),
    ]),
    transporters: new Set(transporters.map((t) => t.name)),
    profiles: new Set(Object.keys(fleet.profiles)),
    records: new Set(fleet.live.map((r) => `${r.vid}|${r.type}|${r.date}`)),
    ownership: ownershipOptions(user.client),
  };
  return { table, checked: checkRows(area, table, known), fleet };
}

/** Import the valid rows of a file (legacy admin.js:176-198 runImport/importRow), one row at a time, each audited. */
export async function runImport(user: CurrentUser, area: Area, file: File) {
  const { checked, fleet } = await preview(user, area, file);
  const ok = checked.filter((c) => c.status === "Valid");
  // Oldest first, so that a later row of the same vehicle finds what the earlier one did.
  if (area === "Installations") ok.sort((a, b) => a.row.Date.localeCompare(b.row.Date));
  const db = dbFor(user);
  const last = area === "Installations" ? await lastDays(db, fleet) : new Map<string, string>();
  let now = fleet;
  let history = 0;
  const batch = `imp-${randomUUID().slice(0, 8)}`;
  const why = `Bulk import ${batch}`;
  let n = 0;
  const failed: string[] = [];
  for (const { row: r } of ok) {
    try {
      if (area === "Fleet") {
        const prof = r["Hardware Profile"] || "DSM";
        await withAuditNote(
          { action: "Imported vehicle", label: r["Vehicle Number"], reason: why, byName: user.fullName },
          () =>
            db.vehicle.create({
              data: {
                companyId: user.client.companyId,
                customerId: user.client.id,
                code: norm(r["Vehicle Number"]),
                plate: r["Vehicle Number"].toUpperCase(),
                fleet: r["Fleet Name"] || null,
                transporter: r.Transporter,
                region: r.Region || CITY_REGION[r.City] || null,
                city: r.City || null,
                vehicleType: r["Vehicle Type"] || null,
                make: r.Make || null,
                model: r.Model || null,
                year: r.Year || null,
                status: "Active",
                inRegister: true,
                created: true,
                source: "PORTAL",
                // legacy: the profile's items and the common items start as "not fitted yet"
                hw: Object.fromEntries(
                  [...(fleet.profiles[prof] ?? CAMS.slice(0, 3)), ...COMMON_HW].map((h) => [h, false]),
                ),
              },
            }),
        );
      } else if (area === "Devices") {
        await devicesService.create(db, user, {
          serial: r["Serial Number"],
          type: r["Device Type"] as never,
          model: r.Model,
          ownership: r["Ownership Status"],
          supplier: r.Supplier,
          stage: r.Stage || "Available",
          location: r.Location || "Core9 store",
          purchaseDate: r["Purchase Date"],
          warrantyUntil: r["Warranty Until"],
          reason: why,
        });
      } else if (area === "Inventory") {
        const d = fleet.dmap[r["Serial Number"]];
        await devicesService.move(
          db,
          user,
          { serial: d.serial, stage: d.stage ?? null, vid: d.vid ?? null, location: d.location ?? null },
          r["Move To Stage"],
          {
            reason: r.Reason,
            vendor: r["Repair Vendor"] || null,
            location: r.Location || null,
            vid: r["Move To Stage"] === "Allocated" ? norm(r["Allocate To Vehicle"]) : null,
            batch,
          },
        );
      } else if (area === "Transporters") {
        await withAuditNote(
          { action: "Imported transporter", label: r.Transporter, reason: why, byName: user.fullName },
          () =>
            db.transporter.create({
              data: {
                companyId: user.client.companyId,
                customerId: user.client.id,
                name: r.Transporter,
                region: r.Region || null,
                contact: r["Contact Person"] || null,
                phone: r.Phone || null,
                email: r.Email || null,
              },
            }),
        );
      } else {
        // Installations / Services: a submitted record from the sheet; installations run their device effects.
        const v = now.vmap[norm(r["Vehicle Number"])];
        const past =
          area === "Installations" &&
          isPast(
            { type: r["Activity Type"], vid: v.id, date: r.Date, device: r["Device Serial"], newDevice: r["New Device Serial"] ?? "" },
            { vehicle: v, device: (s) => now.dmap[s], last: (id) => last.get(id) ?? "" },
          );
        const rec = await withAuditNote(
          {
            action: "Imported record",
            label: `${v.plate} · ${r["Activity Type"]}`,
            reason: why,
            byName: user.fullName,
          },
          () =>
            db.serviceRecord.create({
              data: {
                companyId: user.client.companyId,
                customerId: user.client.id,
                code: `bi-${randomUUID().replace(/-/g, "").slice(0, 12)}`,
                type: r["Activity Type"],
                module: area === "Installations" ? "Installation" : "Service",
                vid: v.id,
                plate: v.plate,
                date: new Date(`${r.Date}T00:00:00Z`),
                status: "Submitted",
                locked: true,
                techName: r.Technician || null,
                device: area === "Installations" ? r["Device Serial"] : (v.devices[0]?.serial ?? null),
                newDevice: r["New Device Serial"] || null,
                removeTo: "Awaiting Repair",
                tampering: (r.Tampering || "")
                  .split(/[;,]/)
                  .map((x) => x.trim())
                  .filter(Boolean),
                notes: r.Notes || null,
                location: v.city ?? null,
                src: "Bulk import",
                source: "PORTAL",
                submittedAt: new Date(),
                submittedBy: user.fullName,
                extra: { importBatch: batch, ...(past && { history: true }) },
              },
            }),
        );
        if (past) history++;
        else if (area === "Installations") {
          await recordsService.applyEffects(db, user, await loadFleet(user), rec);
          now = await loadFleet(user);
        }
        if (area === "Installations") for (const id of [v.id, r["Device Serial"], r["New Device Serial"]]) if (id) later(last, id, r.Date);
      }
      n++;
    } catch (err) {
      failed.push(`Row ${r._row}: ${(err as Error).message}`);
    }
  }
  await withAuditNote(
    {
      action: `Bulk imported ${n} ${area.toLowerCase()} rows`,
      label: `${area} import · ${file.name}`,
      reason: `File ${file.name}`,
      byName: user.fullName,
    },
    () =>
      db.auditLog.create({
        data: {
          companyId: user.client.companyId,
          customerId: user.client.id,
          entityType: "Import",
          entityId: batch,
          action: `Bulk imported ${n} ${area.toLowerCase()} rows`,
          label: `${area} import · ${file.name}`,
          byName: user.fullName,
          userId: user.id,
        },
      }),
  );
  return { imported: n, history, failed, skipped: checked.length - ok.length };
}

const later = (m: Map<string, string>, id: string, day: string) => {
  if (day > (m.get(id) ?? "")) m.set(id, day);
};

/** The last day anything is known about each vehicle and device. A move made for a visit counts on the day of the visit. */
async function lastDays(db: AppDb, fleet: Fleet) {
  const days = new Map<string, string>();
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  const visit = new Map<string, string>();
  for (const r of fleet.live) {
    if (r.date) visit.set(r.id, r.date);
    if (r.status !== "Submitted" || !r.date || r.module !== "Installation") continue;
    for (const id of [r.vid, r.device, r.newDevice]) if (id) later(days, id, r.date);
  }
  const [life, moves] = await Promise.all([
    db.lifecycleEvent.findMany({ select: { serial: true, vid: true, date: true } }),
    db.deviceMove.findMany({ select: { serial: true, vid: true, at: true, recordCode: true } }),
  ]);
  for (const e of life) for (const id of [e.vid, e.serial]) if (id) later(days, id, iso(e.date));
  for (const m of moves) for (const id of [m.vid, m.serial]) if (id) later(days, id, visit.get(m.recordCode ?? "") ?? iso(m.at));
  return days;
}

export const templateCsv = (area: Area) => `${IMPORT[area].join(",")}\n`;
