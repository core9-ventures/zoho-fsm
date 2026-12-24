import "server-only";
import { readStoredFile } from "@/lib/ds/storage";
import { dbFor, type CurrentUser } from "@/lib/ds/auth";
import { systemDb, withAuditNote, type AppDb } from "@/lib/ds/db";
import { toDsDevice } from "@/lib/ds/devices-map";
import { ConflictError } from "@/lib/ds/errors";
import { loadFleet } from "@/modules/ds/fleet";
import { settings } from "@/modules/ds/invoicing";
import type { Layout } from "@/lib/ds/nav";
import type { Cell } from "@/modules/ds/reports";

/** Export center datasets (legacy admin.js:116-139). Rows respect the person's transporter scope. */
export const DATASETS = {
  fleet: "Fleet",
  devices: "Devices",
  records: "Records",
  moves: "Inventory movements",
  cases: "Tampering cases",
  audit: "Activity log",
} as const;
export type Dataset = keyof typeof DATASETS;

export async function exportDataset(user: CurrentUser, ds: Dataset): Promise<{ head: string[]; rows: Cell[][] }> {
  const fleet = await loadFleet(user);
  const db = dbFor(user);
  switch (ds) {
    case "fleet":
      return {
        head: [
          "Vehicle",
          "Fleet",
          "Transporter",
          "Region",
          "City",
          "Hardware profile",
          "Fleet status",
          "Installed device",
          "Installed",
          "Last service",
          "Next due",
          "Service status",
          "Back camera coiling",
        ],
        rows: fleet.fVehicles.map((v) => [
          v.plate,
          v.fleet ?? "",
          v.transporter ?? "",
          v.region,
          v.city ?? "",
          v.profile,
          v.fleetStatus,
          v.devices.map((d) => d.serial).join(", "),
          v.installDate,
          v.lastService,
          v.nextDue,
          { g: "Serviced", a: "To do", r: "Missed", "": "" }[v.rag],
          v.hw?.["Third Camera"] ? (v.backRedo === "Yes" ? "Done" : "Pending") : "No back camera",
        ]),
      };
    case "devices":
      return {
        head: [
          "Serial",
          "Type",
          "Model",
          "Stage",
          "Vehicle",
          "Location",
          "Ownership",
          "IMEI",
          "SIM",
          "Purchase date",
          "Warranty until",
        ],
        rows: fleet.fDevices.map((d) => [
          d.serial,
          d.type ?? "",
          (d.model as string) ?? "",
          d.stage ?? "",
          (d.vid && fleet.vmap[d.vid]?.plate) || "",
          d.location ?? "",
          (d.ownership as string) ?? "",
          (d.imei as string) ?? "",
          (d.sim as string) ?? "",
          (d.purchaseDate as string) ?? "",
          (d.warrantyUntil as string) ?? "",
        ]),
      };
    case "records":
      return {
        head: [
          "Record id",
          "Date",
          "Vehicle",
          "Transporter",
          "Activity",
          "Counted as",
          "Status",
          "Device",
          "New device",
          "Technician",
          "Tampering",
          "Source",
        ],
        rows: fleet.fRecords.map((r) => [
          r.id,
          r.date ?? "",
          r.plate ?? "",
          (r.vid && fleet.vmap[r.vid]?.transporter) || "",
          r.type,
          r.svcRole ?? "",
          r.status ?? "",
          r.device ?? "",
          r.newDevice ?? "",
          r.techName ?? "",
          r.tampering.join(", "),
          fleet.recordExtra.get(r.id)?.src ?? "",
        ]),
      };
    case "moves": {
      const moves = await db.deviceMove.findMany({ orderBy: { at: "desc" } });
      return {
        head: ["When", "Device", "From", "To", "Vehicle", "Vendor", "Location", "By", "Reason", "Record"],
        rows: moves
          .filter((m) => fleet.vOk(m.vid))
          .map((m) => [
            m.at.toISOString(),
            m.serial,
            m.from ?? "",
            m.to ?? "",
            (m.vid && fleet.vmap[m.vid]?.plate) || "",
            m.vendor ?? "",
            m.location ?? "",
            m.byName ?? "",
            m.reason ?? "",
            m.recordCode ?? "",
          ]),
      };
    }
    case "cases":
      return {
        head: [
          "Reported on",
          "Vehicle",
          "Transporter",
          "Parts tampered",
          "How it was found",
          "Matching visit",
          "Status",
          "Follow-ups",
        ],
        rows: fleet.fCases.map((c) => [
          c.date,
          c.plate ?? "",
          (c.vid && fleet.vmap[c.vid]?.transporter) || "",
          c.tampering.join(", "),
          c.src,
          c.rec ? `${c.rec.type} ${c.rec.date}` : "",
          c.status,
          c.followups.length,
        ]),
      };
    case "audit": {
      const rows = await db.auditLog.findMany({ orderBy: { createdAt: "desc" }, take: 20_000 });
      return {
        head: ["When", "Who", "Area", "Record", "Action", "Reason"],
        rows: rows.map((a) => [
          a.createdAt.toISOString(),
          a.byName ?? a.userId ?? "",
          a.entityType,
          a.label ?? a.entityId,
          a.action,
          a.reason ?? "",
        ]),
      };
    }
  }
}

/**
 * Staff names: the canonical spelling of each technician (legacy users.js:152-160). One list for every client of the
 * company (FSM: StaffName is per company). Super Admin / admins.
 */
export const staffNames = {
  list: (user: CurrentUser) =>
    systemDb("staff-names").staffName.findMany({
      where: { companyId: user.client.companyId },
      orderBy: { name: "asc" },
    }),
  async save(user: CurrentUser, raw: string, name: string) {
    const key = raw.trim();
    if (!key || !name.trim()) throw new ConflictError("Enter both spellings.");
    return withAuditNote({ action: "Updated a staff name", label: name, byName: user.fullName }, () =>
      systemDb("staff-names", user.id).staffName.upsert({
        where: { companyId_key: { companyId: user.client.companyId, key } },
        update: { name: name.trim(), updatedBy: user.fullName },
        create: { companyId: user.client.companyId, key, name: name.trim(), updatedBy: user.fullName },
      }),
    );
  },
  async remove(user: CurrentUser, key: string) {
    return withAuditNote({ action: "Removed a staff name", label: key, byName: user.fullName }, () =>
      systemDb("staff-names", user.id).staffName.deleteMany({ where: { companyId: user.client.companyId, key } }),
    );
  },
};

/** Client layout (Admin › Layout): menu order and names, pages hidden for everyone, embedded pages (legacy app.js:82-83). */
export type { Layout };
export const getLayout = (db: AppDb) => settings.get<Layout>(db, "labels", {});
export const saveLayout = (db: AppDb, user: CurrentUser, layout: Layout) =>
  settings.set(db, user, "labels", layout, "Changed the layout");

/** Client brand (Admin › Brand): the logo shown in the menu (legacy config/brand). */
export type Brand = { logoKey?: string; contentType?: string; updatedAt?: number };
export const getBrand = (db: AppDb) => settings.get<Brand>(db, "brand", {});
export const saveBrand = (db: AppDb, user: CurrentUser, brand: Brand, action: string) =>
  settings.set(db, user, "brand", brand, action);

/**
 * Full backup in the old portal's format ("drivesense-portal-backup", legacy server/lib/backup.js), so it can be read
 * by the importer or the old portal. Super Admin only.
 */
export async function backupExport(user: CurrentUser) {
  const db = dbFor(user);
  const [vehicles, devices, records, moves, invoices, dnotes, corrections, settingsRows, atts] = await Promise.all([
    db.vehicle.findMany({ where: { source: "PORTAL" } }),
    db.device.findMany({ where: { source: "PORTAL" } }),
    db.serviceRecord.findMany({ where: { source: "PORTAL" } }),
    db.deviceMove.findMany(),
    db.invoice.findMany({ where: { historical: false }, include: { lines: true } }),
    db.deliveryNote.findMany(),
    db.correction.findMany(),
    db.customerSetting.findMany(),
    db.attachment.findMany(),
  ]);
  const docs: Record<string, unknown> = {};
  const p = user.client.key === "ul" ? "" : `c/${user.client.key}/`;
  for (const v of vehicles)
    docs[`${p}vehicles/${v.code}`] = {
      ...(v.extra as object),
      plate: v.plate,
      fleet: v.fleet,
      transporter: v.transporter,
      region: v.region,
      city: v.city,
      status: v.status,
      hw: v.hw,
      hwSet: v.hwSet,
      backRedo: v.backRedo,
      archived: v.archived,
      inRegister: v.inRegister,
      created: v.created,
    };
  for (const d of devices.map(toDsDevice))
    docs[`${p}devices/${d.serial}`] = {
      serial: d.serial,
      type: d.type,
      model: d.model,
      ownership: d.ownership,
      stage: d.stage,
      vid: d.vid,
      location: d.location,
      notes: d.notes,
      archived: d.archived,
    };
  for (const r of records)
    docs[`${p}records/${r.code}`] = {
      ...(r.extra as object),
      id: r.code,
      type: r.type,
      vid: r.vid,
      plate: r.plate,
      date: r.date?.toISOString().slice(0, 10),
      status: r.status,
      techName: r.techName,
      device: r.device,
      newDevice: r.newDevice,
      tampering: r.tampering,
      checks: r.checks,
      hwCheck: r.hwCheck,
      notes: r.notes,
      sig: r.sig,
      gps: r.gps,
      locked: r.locked,
      archived: r.archived,
    };
  for (const m of moves)
    docs[`${p}moves/${m.code}`] = {
      at: m.at.getTime(),
      by: m.byName,
      serial: m.serial,
      from: m.from,
      to: m.to,
      vid: m.vid,
      reason: m.reason,
      vendor: m.vendor,
      recId: m.recordCode,
      event: m.event,
    };
  for (const i of invoices)
    docs[`${p}invoices/${i.id}`] = {
      id: i.id,
      no: i.number,
      kind: i.kind,
      period: i.period,
      scope: i.scope,
      subtotal: Number(i.subTotal),
      tax: Number(i.tax),
      total: Number(i.total),
      currency: i.currency,
      status: i.status,
      lines: i.lines.map((l) => ({
        recId: l.recordCode,
        date: l.date?.toISOString().slice(0, 10),
        plate: l.plate,
        transporter: l.transporter,
        fleet: l.fleet,
        type: l.type,
        amount: Number(l.lineTotal),
      })),
    };
  for (const d of dnotes)
    docs[`${p}dnotes/${d.code}`] = {
      assetId: d.attachmentId,
      recIds: d.recordCodes,
      vids: d.vids,
      files: d.files,
      kind: d.kind,
    };
  for (const c of corrections)
    docs[`${p}corrections/${c.code}`] = {
      id: c.code,
      recId: c.recordCode,
      plate: c.plate,
      type: c.type,
      reason: c.reason,
      by: c.byName,
      at: c.at.getTime(),
      status: c.status,
    };
  for (const s of settingsRows) docs[`${p}${s.key === "rates" ? "finance/rates" : `config/${s.key}`}`] = s.value;
  const assets: Record<string, { type: string; data: string }> = {};
  for (const a of atts) {
    const buf = await readStoredFile(a.storageKey).catch(() => null);
    if (buf)
      assets[a.id] = { type: a.contentType ?? "application/octet-stream", data: buf.toString("base64") };
  }
  return {
    format: "drivesense-portal-backup",
    version: 2,
    at: new Date().toISOString(),
    from: "drivesense-portal (Next.js)",
    docs,
    assets,
    counts: { docs: Object.keys(docs).length, files: Object.keys(assets).length },
  };
}
