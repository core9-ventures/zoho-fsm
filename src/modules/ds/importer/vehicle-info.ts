/**
 * DriveSense "Vehicle Information" exports (.xlsx) → the portal. Shared by the scripts (pnpm import:fleet,
 * pnpm fix:device-clashes) and Admin › DriveSense files. Every function writes through the transaction it is given,
 * which must be allowed to see every client (the database owner, or `systemTx`). Rules: fleet-export.ts and
 * device-clashes.ts.
 */
import ExcelJS from "exceljs";
import type { Prisma } from "@prisma/client";
import { KNOWN_CLIENTS, ownDevices } from "@/lib/ds/clients";
import { statusFromStage } from "@/lib/ds/devices-map";
import { planDeviceClashes, type DeviceClash } from "./device-clashes";
import { groupTarget, isRemovedGroup, planFleetExport, type ExportVehicle } from "./fleet-export";
import { fleetMoved, movedTo } from "@/modules/ds/moves/moves.rules";
import { plateId, UNINSTALLED } from "@/modules/ds/vehicles/vehicles.rules";

type Tx = Prisma.TransactionClient;

/** `tx` does not pass the ds db layer, which keeps the FSM status in step with the stage: done here. */
const staged = (stage: "Installed" | "Removed") => ({ stage, status: statusFromStage(stage) });

const COLS = {
  plate: "Vehicle Number",
  group: "Fleet/Transport Company",
  device: "Device No.",
  sim: "SIM number",
  installedOn: "Installation Time",
};
const day = (s: string | null) => (s ? new Date(`${s}T00:00:00Z`) : null);
const clientName = (id: string) => KNOWN_CLIENTS[id]?.shortName ?? id;

function text(c: ExcelJS.Cell): string {
  const v = c.value;
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return (c.text ?? "").trim();
}

/** The rows of one export: a file path (scripts) or its bytes (upload). */
export async function readVehicleInfo(source: string | ArrayBuffer): Promise<ExportVehicle[]> {
  const wb = new ExcelJS.Workbook();
  if (typeof source === "string") await wb.xlsx.readFile(source);
  else await wb.xlsx.load(source);
  const ws = wb.worksheets[0];
  if (!ws) throw new Error("The file has no sheet.");
  const at: Record<string, number> = {};
  ws.getRow(1).eachCell((c, i) => (at[text(c)] = i));
  for (const h of Object.values(COLS))
    if (!at[h]) throw new Error(`This is not a DriveSense Vehicle Information export (no "${h}" column).`);
  const rows: ExportVehicle[] = [];
  for (let r = 2; r <= ws.rowCount; r++) {
    const get = (h: string) => text(ws.getRow(r).getCell(at[h]));
    const on = get(COLS.installedOn).slice(0, 10);
    if (get(COLS.plate))
      rows.push({
        plate: get(COLS.plate),
        group: get(COLS.group),
        device: get(COLS.device),
        sim: get(COLS.sim),
        installedOn: /^\d{4}-\d{2}-\d{2}$/.test(on) ? on : "",
      });
  }
  return rows;
}

export type FleetReport = {
  /** The client's ds-job key ("ul"). */
  customerId: string;
  inFile: number;
  added: number;
  madeActive: number;
  devicesAdded: number;
  devicesTakenOut: string[];
  serialsFilledIn: number;
  sameDeviceOtherPlate: string[];
  activeButNotInFile: string[];
  /** Those of them that DriveSense has in its group of removed devices. Only reported. */
  removedThere: string[];
  /** "JW9066: 67152501737 is on JV-9128": marked as uninstalled. */
  deviceMovedAway: string[];
  keptArchived: string[];
};

/*
 * FSM merge: the planning files (fleet-export.ts, device-clashes.ts) still name clients by their ds-job key ("ul") in
 * their `customerId` fields. Here, where rows are written, the key is turned into the FSM Customer of the company
 * (Customer.legacyId), and every query also filters the company, because `tx` bypasses the tenant extension.
 */
type Clients = { idOf: Map<string, string>; keyOf: Map<string, string>; deleted: Set<string> };
async function companyClients(tx: Tx, companyId: string): Promise<Clients> {
  const rows = await tx.customer.findMany({
    where: { companyId, legacyId: { not: null } },
    select: { id: true, legacyId: true, deletedAt: true },
  });
  const live = rows.filter((c) => !c.deletedAt);
  return {
    idOf: new Map(live.map((c) => [c.legacyId as string, c.id])),
    keyOf: new Map(live.map((c) => [c.id, c.legacyId as string])),
    deleted: new Set(rows.filter((c) => c.deletedAt).map((c) => c.legacyId as string)),
  };
}

/**
 * Each vehicle's current device, SIM and active status, and the vehicles the portal lacks. Only groups that
 * `groupTarget` knows are loaded (Unilever's account: Unilever, Allied, KKC, Haq, POC); others are skipped.
 * `companyId` is the FSM company that owns the DriveSense clients (Core9's).
 */
export async function applyFleetExport(tx: Tx, companyId: string, rows: ExportVehicle[], dry: boolean) {
  const byClient = new Map<string, ExportVehicle[]>();
  const skipped: Record<string, number> = {};
  const clients = await companyClients(tx, companyId);
  // A vehicle someone moved to another client in the portal stays there, whatever its DriveSense group says.
  const all = await tx.vehicle.findMany({
    where: { companyId, deletedAt: null },
    select: { code: true, plate: true, customerId: true, extra: true },
  });
  const nowAt = movedTo(all.map((v) => ({ ...v, client: clients.keyOf.get(v.customerId) ?? "" })).filter((v) => v.client));
  const byGroup = new Set<string>();
  const removed = new Set(rows.filter((r) => isRemovedGroup(r.group)).map((r) => plateId(r.plate)));
  for (const r of rows) {
    const t = groupTarget(r.group, r.account);
    const moved = t && nowAt(t.customerId, r.plate);
    // A client that was deleted in the portal is not made again. Its vehicles that were moved to another client go on.
    if (!t || (!moved && clients.deleted.has(t.customerId))) skipped[r.group] = (skipped[r.group] ?? 0) + 1;
    else {
      if (!moved) byGroup.add(t.customerId);
      const key = moved ?? t.customerId;
      byClient.set(key, [...(byClient.get(key) ?? []), r]);
    }
  }
  const reports: FleetReport[] = [];
  for (const [key, mine] of byClient) {
    const existing = clients.idOf.get(key);
    const [vs, ds] = existing
      ? await Promise.all([
          tx.vehicle.findMany({
            where: { companyId, customerId: existing, deletedAt: null },
            select: {
              code: true,
              fleet: true,
              transporter: true,
              installDate: true,
              status: true,
              inRegister: true,
              archived: true,
              archivedReason: true,
              extra: true,
            },
          }),
          tx.device
            .findMany({
              where: { companyId, customerId: existing, deletedAt: null },
              select: { deviceId: true, vid: true, stage: true },
            })
            .then((list) => list.map((d) => ({ serial: d.deviceId, vid: d.vid, stage: d.stage }))),
        ])
      : [[], []];
    const plan = planFleetExport(
      mine,
      vs.map((v) => ({ ...v, fleetMoved: fleetMoved(v.extra), installDate: v.installDate ? v.installDate.toISOString().slice(0, 10) : null })),
      ds,
    );
    reports.push({
      customerId: key,
      inFile: mine.length,
      added: plan.vehicles.filter((v) => v.isNew).length,
      madeActive: plan.vehicles.filter((v) => v.reactivated).length,
      devicesAdded: plan.devices.filter((d) => d.isNew).length,
      devicesTakenOut: plan.takenOut.map((t) => `${t.serial} on ${t.vid}`),
      serialsFilledIn: plan.placeholders.length,
      sameDeviceOtherPlate: plan.plateDiffers.map((p) => `${p.inFile} = ${p.code}`),
      // A client that only has moved vehicles in this file: its others were never meant to be in it.
      activeButNotInFile: byGroup.has(key) ? plan.activeNotInFile : [],
      removedThere: byGroup.has(key) ? plan.activeNotInFile.filter((c) => removed.has(c)) : [],
      deviceMovedAway: plan.left.map((l) => `${l.code}: ${l.serial} is on ${l.movedTo}`),
      keptArchived: plan.keptArchived,
    });
    if (dry) continue;

    let customerId = existing;
    if (!customerId) {
      const k = KNOWN_CLIENTS[key];
      customerId = (
        await tx.customer.create({
          data: { companyId, legacyId: key, type: "BUSINESS", name: k?.name ?? key, shortName: k?.shortName ?? null },
          select: { id: true },
        })
      ).id;
      clients.idOf.set(key, customerId);
      clients.keyOf.set(customerId, key);
    }
    const scope = { companyId, customerId, deletedAt: null };
    // The placeholder becomes the real device, unless that device is registered already.
    const known = new Set(ds.map((d) => d.serial));
    for (const p of plan.placeholders) {
      await tx.device.updateMany({
        where: { ...scope, deviceId: p.serial },
        data: known.has(p.became) ? { deletedAt: new Date() } : { deviceId: p.became },
      });
      known.add(p.became);
    }
    for (const t of plan.takenOut)
      await tx.device.updateMany({
        where: { ...scope, deviceId: t.serial },
        data: {
          ...staged("Removed"),
          vid: null,
          location: null,
          notes: `Was on ${t.vid}; DriveSense shows device ${t.replacedBy} on it now. Where it went is not recorded.`,
        },
      });
    for (const v of plan.vehicles) {
      const data = {
        fleet: v.fleet,
        transporter: v.transporter,
        device: v.device,
        ...(v.sim ? { sim: v.sim } : {}),
        installDate: day(v.installDate),
        status: "Active",
        inRegister: true,
        ...(v.restore ? { archived: false, archivedReason: null } : {}),
      };
      await tx.vehicle.upsert({
        where: { customerId_code: { customerId, code: v.code } },
        update: data,
        create: {
          ...data,
          companyId,
          customerId,
          code: v.code,
          plate: v.plate,
          source: "LEGACY",
          extra: { driveSenseGroup: v.group },
        },
      });
    }
    // The export confirms the device, so the note on a placeholder no longer holds.
    await tx.device.updateMany({
      where: {
        ...scope,
        deviceId: { in: plan.devices.map((d) => d.serial) },
        notes: { startsWith: "Device number not recorded yet" },
      },
      data: { notes: null },
    });
    for (const d of plan.devices) {
      const data = {
        unconfirmed: false,
        ...staged("Installed"),
        vid: d.vid,
        location: "Installed in vehicle",
        ...(d.sim ? { simNo: d.sim } : {}),
        ...(d.installedOn ? { installedOn: d.installedOn } : {}),
      };
      // FSM has no unique (customer, device id): find it, then update or register it.
      const found = await tx.device.findFirst({ where: { ...scope, deviceId: d.serial }, select: { id: true } });
      if (found) await tx.device.update({ where: { id: found.id }, data });
      else
        await tx.device.create({
          data: {
            simNo: "",
            ...data,
            companyId,
            customerId,
            deviceId: d.serial,
            deviceType: "DriveSense Device",
            // FSM requires an IMEI: "" when not known.
            imei: "",
            ownership: ownDevices(key),
            source: "LEGACY",
          },
        });
    }
    // Kept with its records, and active again as soon as DriveSense shows a device on it.
    for (const l of plan.left) {
      await tx.vehicle.updateMany({ where: { ...scope, code: l.code }, data: { status: UNINSTALLED, device: null } });
      const code = `mv-left-${l.serial}-${l.code}`;
      if (!(await tx.deviceMove.findFirst({ where: { customerId, code } })))
        await tx.deviceMove.create({
          data: { companyId, customerId, code, at: new Date(), byName: "DriveSense", serial: l.serial, from: "Installed", to: "Installed", vid: l.code, reason: `Now on ${l.movedTo}`, event: "Moved" },
        });
    }
  }
  return { reports, skipped };
}

/** Devices shown as installed at two clients: the newest file entry decides (device-clashes.ts). */
export async function applyDeviceClashes(tx: Tx, companyId: string, rows: ExportVehicle[], dry: boolean) {
  const clients = await companyClients(tx, companyId);
  const [devices, vehicles] = await Promise.all([
    tx.device.findMany({
      where: {
        companyId,
        customerId: { in: [...clients.keyOf.keys()] },
        stage: "Installed",
        deletedAt: null,
        archived: false,
        vid: { not: null },
      },
      select: { customerId: true, deviceId: true, vid: true, installedOn: true },
    }),
    tx.vehicle.findMany({ where: { companyId, deletedAt: null }, select: { customerId: true, code: true, plate: true, extra: true } }),
  ]);
  const nowAt = movedTo(vehicles.map((v) => ({ ...v, client: clients.keyOf.get(v.customerId) ?? "" })).filter((v) => v.client));
  const plateOf = new Map(vehicles.map((v) => [`${v.customerId}|${v.code}`, v.plate]));
  const plan = planDeviceClashes(
    devices.map((d) => ({
      customerId: clients.keyOf.get(d.customerId!) ?? d.customerId!,
      serial: d.deviceId,
      vid: d.vid!,
      plate: plateOf.get(`${d.customerId}|${d.vid}`) ?? d.vid!,
      installedOn: d.installedOn ?? "",
    })),
    rows.map((e) => {
      const client = groupTarget(e.group, e.account)?.customerId;
      return {
        plate: e.plate,
        group: e.group,
        device: e.device,
        installedOn: e.installedOn,
        client: client && (nowAt(client, e.plate) ?? client),
      };
    }),
  );
  let uninstalled = 0;
  if (!dry)
    for (const c of plan)
      for (const d of c.remove) {
        const customerId = clients.idOf.get(d.customerId) ?? d.customerId;
        const scope = { companyId, customerId, deletedAt: null };
        const to = c.keep ? `${clientName(c.keep.customerId)} ${c.keep.plate}` : "no vehicle";
        await tx.device.updateMany({
          where: { ...scope, deviceId: d.serial },
          data: { ...staged("Removed"), vid: null, location: null, notes: `Was on ${d.plate}; now on ${to}. ${c.why}.` },
        });
        // One move per device and client (ds-job key in the code), so running it again adds nothing.
        const code = `mv-clash-${d.customerId}-${d.serial}`;
        if (!(await tx.deviceMove.findFirst({ where: { customerId, code } })))
          await tx.deviceMove.create({
            data: {
              companyId,
              customerId,
              code,
              at: new Date(`${c.movedOn || new Date().toISOString().slice(0, 10)}T00:00:00Z`),
              byName: "DriveSense files",
              serial: d.serial,
              from: "Installed",
              to: "Removed",
              vid: d.vid,
              reason: `Now on ${to}`,
              event: "Removed",
            },
          });
        const other = await tx.device.count({
          where: { ...scope, vid: d.vid, stage: "Installed", archived: false },
        });
        if (!other) {
          await tx.vehicle.updateMany({
            where: { ...scope, code: d.vid },
            data: { status: UNINSTALLED, device: null },
          });
          uninstalled++;
        }
      }
  return { plan, uninstalled };
}

/** One line per clash, in plain words. */
export const describeClash = (c: DeviceClash) =>
  `${c.serial}: ${c.keep ? `stays on ${clientName(c.keep.customerId)} ${c.keep.plate}` : "on no vehicle"}; off ${c.remove
    .map((d) => `${clientName(d.customerId)} ${d.plate}`)
    .join(", ")}. ${c.why}.`;
