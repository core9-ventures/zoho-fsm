import "server-only";
import ExcelJS from "exceljs";
import { Prisma } from "@prisma/client";
import {
  DEVICE_STATUSES,
  IMPORT_HEADERS,
  IMPORT_MAX_BYTES,
  IMPORT_MAX_ROWS,
  PHONE_STOCK_MAX,
  deviceRowSchema,
  type DeviceChoice,
  type DeviceItem,
  type DeviceListQuery,
  type DeviceLookup,
  type DeviceRow,
  type DeviceStatus,
  type ImportConflict,
  type ImportIssue,
  type ImportPreview,
  type ImportResult,
} from "./devices.schema";
import type { CurrentUser } from "@/lib/auth";
import type { AppDb } from "@/lib/db";
import { BadRequestError, ForbiddenError, NotFoundError } from "@/lib/errors";
import { paged, toSkipTake, type PagedResult } from "@/lib/pagination";
import { DEVICE_TYPES } from "@/modules/installations/installations.schema";
import { dateRangeWhere } from "@/lib/date-range";

const companyOf = (actor: CurrentUser) => {
  if (!actor.companyId) throw new ForbiddenError("This action needs a company account.");
  return actor.companyId;
};

const lower = (s: string) => s.trim().toLowerCase();
const digits = (s: string) => s.replace(/\D/g, "");
const statusOf = (s: string): DeviceStatus =>
  (DEVICE_STATUSES as readonly string[]).includes(s) ? (s as DeviceStatus) : "FREE";

/**
 * The vehicle and customer of each device that is installed: from its vehicle asset, or (devices linked before vehicles
 * were assets) from the installation record. Empty for a device in stock.
 */
export async function vehiclesOfDevices(
  db: AppDb,
  rows: { id: string; assetId: string | null; installationId: string | null }[],
): Promise<Map<string, { vehicleNo: string; customerName: string }>> {
  const out = new Map<string, { vehicleNo: string; customerName: string }>();
  const assetIds = [...new Set(rows.map((r) => r.assetId).filter((x): x is string => !!x))];
  const assets = assetIds.length
    ? new Map(
        (
          await db.asset.findMany({ where: { id: { in: assetIds } }, select: { id: true, name: true, customer: { select: { name: true } } } })
        ).map((a) => [a.id, { vehicleNo: a.name, customerName: a.customer.name }]),
      )
    : new Map<string, { vehicleNo: string; customerName: string }>();
  const instIds = rows.filter((r) => !(r.assetId && assets.has(r.assetId))).map((r) => r.installationId).filter((x): x is string => !!x);
  const insts = instIds.length
    ? new Map(
        (
          await db.installation.findMany({
            where: { id: { in: instIds } },
            select: { id: true, vehicleNo: true, customer: { select: { name: true } } },
          })
        ).map((i) => [i.id, { vehicleNo: i.vehicleNo, customerName: i.customer?.name ?? "" }]),
      )
    : new Map<string, { vehicleNo: string; customerName: string }>();
  for (const r of rows) {
    const v = (r.assetId ? assets.get(r.assetId) : undefined) ?? (r.installationId ? insts.get(r.installationId) : undefined);
    if (v) out.set(r.id, v);
  }
  return out;
}

/** A file row with where it was (spreadsheet row number, 1 = the header). */
type SheetRow = { row: number; deviceId: string; simNo: string; deviceType: string; imei: string };

const HEADER_KEYS: Record<string, keyof Omit<SheetRow, "row">> = {
  deviceid: "deviceId",
  device: "deviceId",
  simno: "simNo",
  sim: "simNo",
  simnumber: "simNo",
  devicemodel: "deviceType",
  model: "deviceType",
  devicetype: "deviceType", // the old header of this column
  type: "deviceType",
  imei: "imei",
  imeino: "imei",
  imeinumber: "imei",
};

/** A cell as the text the person sees (numbers, rich text and formulas included). */
function cellText(v: ExcelJS.CellValue): string {
  if (v == null) return "";
  if (typeof v === "string") return v.trim();
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  if (v instanceof Date) return v.toISOString();
  if (typeof v === "object") {
    if ("richText" in v) return v.richText.map((t) => t.text).join("").trim();
    if ("result" in v && v.result != null) return cellText(v.result as ExcelJS.CellValue);
    if ("text" in v && typeof v.text === "string") return v.text.trim();
  }
  return "";
}

/** Reads the sheet named "Devices" (or the first sheet) of an Excel file. */
export async function readSheet(buffer: ArrayBuffer): Promise<SheetRow[]> {
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(buffer);
  } catch {
    throw new BadRequestError("Could not read this file. Upload an Excel file (.xlsx).", {
      file: ["Upload an Excel file (.xlsx)."],
    });
  }
  const ws = wb.getWorksheet("Devices") ?? wb.worksheets[0];
  if (!ws) throw new BadRequestError("The file has no sheet.", { file: ["The file has no sheet."] });

  const column: Partial<Record<keyof Omit<SheetRow, "row">, number>> = {};
  ws.getRow(1).eachCell((cell, col) => {
    const key = HEADER_KEYS[cellText(cell.value).toLowerCase().replace(/[^a-z]/g, "")];
    if (key && column[key] === undefined) column[key] = col;
  });
  const missing = (["deviceId", "simNo", "deviceType", "imei"] as const).filter((k) => column[k] === undefined);
  if (missing.length > 0) {
    const message = `The first row must have the columns: ${IMPORT_HEADERS.join(", ")}.`;
    throw new BadRequestError(message, { file: [message] });
  }

  const rows: SheetRow[] = [];
  for (let n = 2; n <= ws.rowCount; n++) {
    const r = ws.getRow(n);
    const row: SheetRow = {
      row: n,
      deviceId: cellText(r.getCell(column.deviceId!).value),
      simNo: cellText(r.getCell(column.simNo!).value),
      deviceType: cellText(r.getCell(column.deviceType!).value),
      imei: cellText(r.getCell(column.imei!).value),
    };
    // A completely empty row is skipped (people leave blank lines at the end).
    if (!row.deviceId && !row.simNo && !row.deviceType && !row.imei) continue;
    rows.push(row);
    if (rows.length > IMPORT_MAX_ROWS) {
      const message = `A file can have at most ${IMPORT_MAX_ROWS} devices. Split it into smaller files.`;
      throw new BadRequestError(message, { file: [message] });
    }
  }
  if (rows.length === 0) {
    const message = "The file has no devices. Fill the rows under the header.";
    throw new BadRequestError(message, { file: [message] });
  }
  return rows;
}

/** The dummy example file the office can download and fill. */
export async function sampleWorkbook(): Promise<Buffer> {
  const luhn = (body: string) => {
    let sum = 0;
    [...body].reverse().forEach((ch, i) => {
      let d = Number(ch);
      if (i % 2 === 0) {
        d *= 2;
        if (d > 9) d -= 9;
      }
      sum += d;
    });
    return String((10 - (sum % 10)) % 10);
  };
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Devices");
  ws.addRow([...IMPORT_HEADERS]);
  for (let n = 1; n <= 12; n++) {
    const body = `35${String(6789 + n).padStart(6, "0")}${String(100200 + n * 37).padStart(7, "0")}`.slice(0, 14);
    ws.addRow([
      `DEV-${1000 + n}`,
      `0300${String(1234500 + n).padStart(7, "0")}`.slice(0, 11),
      DEVICE_TYPES[(n - 1) % DEVICE_TYPES.length],
      body + luhn(body),
    ]);
  }
  const head = ws.getRow(1);
  head.font = { name: "Arial", bold: true, color: { argb: "FFFFFFFF" } };
  head.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1F4E78" } };
  ws.columns = [{ width: 16 }, { width: 16 }, { width: 26 }, { width: 20 }];
  for (const col of ["A", "B", "C", "D"]) ws.getColumn(col).numFmt = "@";
  ws.views = [{ state: "frozen", ySplit: 1 }];
  for (let r = 2; r <= 1000; r++) {
    ws.getCell(`C${r}`).dataValidation = {
      type: "list",
      allowBlank: true,
      showErrorMessage: false, // a list of suggestions only: any other type can be typed
      formulae: [`"${DEVICE_TYPES.join(",")}"`],
    };
  }
  const help = wb.addWorksheet("Instructions");
  [
    "How to fill the Devices sheet",
    "One row per device. Delete the dummy rows and type or paste your own. Keep the header row as it is.",
    "Device ID: required, unique.",
    "SIM No: required, 10 to 25 digits, unique.",
    `Device Model: required, any model name (for example ${DEVICE_TYPES.join(", ")} or your own, such as 9KGP).`,
    "IMEI: required, exactly 15 digits, unique.",
    "Format the columns as Text so Excel keeps the leading zero of a SIM and does not turn an IMEI into 3.5E+14.",
    "A device that is already in stock with other values is shown to you, and you choose whether the new values replace the old ones.",
    "The rows in the Devices sheet are dummy examples, not real devices.",
  ].forEach((t, i) => {
    help.getCell(`A${i + 1}`).value = t;
    help.getCell(`A${i + 1}`).font = { name: "Arial", bold: i === 0 };
  });
  help.getColumn(1).width = 120;
  return Buffer.from(await wb.xlsx.writeBuffer());
}

type Existing = { id: string; deviceId: string; simNo: string; deviceType: string; imei: string; status: string };

/**
 * Checks the file against the stock: which rows are new, which are already in stock (same values, or other values the
 * office has to decide on), and which are wrong. Nothing is written.
 */
async function analyze(db: AppDb, rows: SheetRow[]) {
  const stock: Existing[] = await db.device.findMany({
    select: { id: true, deviceId: true, simNo: true, deviceType: true, imei: true, status: true },
  });
  const byDevice = new Map(stock.map((d) => [lower(d.deviceId), d]));
  const bySim = new Map(stock.map((d) => [digits(d.simNo), d]));
  const byImei = new Map(stock.map((d) => [d.imei, d]));

  const invalid: ImportIssue[] = [];
  const fresh: { row: number; value: DeviceRow }[] = [];
  const conflicts: (ImportConflict & { id: string })[] = [];
  let unchanged = 0;
  const seenDevice = new Map<string, number>();
  const seenSim = new Map<string, number>();
  const seenImei = new Map<string, number>();

  for (const r of rows) {
    const bad = (reason: string) => invalid.push({ row: r.row, deviceId: r.deviceId, reason });
    // The type is matched without caring about capital letters.
    const type = DEVICE_TYPES.find((t) => t.toLowerCase() === r.deviceType.trim().toLowerCase()) ?? r.deviceType;
    const parsed = deviceRowSchema.safeParse({ deviceId: r.deviceId, simNo: r.simNo, deviceType: type, imei: r.imei });
    if (!parsed.success) {
      bad(parsed.error.issues[0].message);
      continue;
    }
    const v = parsed.data;
    const key = lower(v.deviceId);
    const sim = digits(v.simNo);
    const dup =
      (seenDevice.has(key) && `Device ID ${v.deviceId} is also in row ${seenDevice.get(key)}.`) ||
      (seenSim.has(sim) && `SIM ${v.simNo} is also in row ${seenSim.get(sim)}.`) ||
      (seenImei.has(v.imei) && `IMEI ${v.imei} is also in row ${seenImei.get(v.imei)}.`);
    if (dup) {
      bad(dup);
      continue;
    }
    seenDevice.set(key, r.row);
    seenSim.set(sim, r.row);
    seenImei.set(v.imei, r.row);

    const have = byDevice.get(key);
    // A SIM or IMEI that already belongs to another device cannot be given to this one.
    const simOwner = bySim.get(sim);
    if (simOwner && simOwner.id !== have?.id) {
      bad(`SIM ${v.simNo} already belongs to device ${simOwner.deviceId}.`);
      continue;
    }
    const imeiOwner = byImei.get(v.imei);
    if (imeiOwner && imeiOwner.id !== have?.id) {
      bad(`IMEI ${v.imei} already belongs to device ${imeiOwner.deviceId}.`);
      continue;
    }
    if (!have) {
      fresh.push({ row: r.row, value: v });
    } else if (digits(have.simNo) === sim && have.deviceType === v.deviceType && have.imei === v.imei) {
      unchanged++;
    } else {
      conflicts.push({
        id: have.id,
        row: r.row,
        deviceId: have.deviceId,
        existing: { simNo: have.simNo, deviceType: have.deviceType, imei: have.imei, status: statusOf(have.status) },
        incoming: { simNo: v.simNo, deviceType: v.deviceType, imei: v.imei },
      });
    }
  }
  return { fresh, conflicts, unchanged, invalid };
}

async function readUpload(file: File): Promise<SheetRow[]> {
  if (file.size > IMPORT_MAX_BYTES) {
    const message = "The file is too large (5 MB at most).";
    throw new BadRequestError(message, { file: [message] });
  }
  return readSheet(await file.arrayBuffer());
}

/** The filter of the stock list (also used by the Excel export). */
export function deviceListWhere(q: Pick<DeviceListQuery, "status" | "search" | "from" | "to">): Prisma.DeviceWhereInput {
  return {
    // A device archived in the device register has left the stock.
    archived: false,
    ...(q.status ? { status: q.status } : {}),
    ...(q.search
      ? {
          OR: [
            { deviceId: { contains: q.search, mode: "insensitive" } },
            { simNo: { contains: q.search, mode: "insensitive" } },
            { imei: { contains: q.search, mode: "insensitive" } },
            { deviceType: { contains: q.search, mode: "insensitive" } },
          ],
        }
      : {}),
  };
}

export const devicesService = {
  /** Reads and checks an uploaded file without saving anything. */
  async preview(db: AppDb, file: File): Promise<ImportPreview> {
    const rows = await readUpload(file);
    const a = await analyze(db, rows);
    return {
      total: rows.length,
      newCount: a.fresh.length,
      unchangedCount: a.unchanged,
      conflicts: a.conflicts.map((c) => ({
        row: c.row,
        deviceId: c.deviceId,
        existing: c.existing,
        incoming: c.incoming,
      })),
      invalid: a.invalid,
    };
  },

  /**
   * Saves the new devices. `update` lists the Device IDs (of the conflicts) whose stored values are replaced by the
   * file's; every other conflict keeps its old values. A device that is already USED keeps that status.
   */
  async import(db: AppDb, actor: CurrentUser, file: File, update: string[]): Promise<ImportResult> {
    const companyId = companyOf(actor);
    const rows = await readUpload(file);
    const a = await analyze(db, rows);
    const replace = new Set(update.map(lower));
    const chosen = a.conflicts.filter((c) => replace.has(lower(c.deviceId)));
    await db.$withTx(async () => {
      for (let i = 0; i < a.fresh.length; i += 1000) {
        await db.device.createMany({
          data: a.fresh.slice(i, i + 1000).map((f) => ({
            companyId,
            deviceId: f.value.deviceId,
            simNo: f.value.simNo,
            deviceType: f.value.deviceType,
            imei: f.value.imei,
          })),
        });
      }
      for (const c of chosen) {
        await db.device.update({
          where: { id: c.id },
          data: { simNo: c.incoming.simNo, deviceType: c.incoming.deviceType, imei: c.incoming.imei },
        });
      }
    });
    return {
      added: a.fresh.length,
      updated: chosen.length,
      kept: a.conflicts.length - chosen.length,
      unchanged: a.unchanged,
      invalid: a.invalid,
    };
  },

  async list(db: AppDb, q: DeviceListQuery): Promise<PagedResult<DeviceItem>> {
    const where = { AND: [deviceListWhere(q), await dateRangeWhere(db, q, "createdAt")] };
    const [rows, total] = await Promise.all([
      db.device.findMany({ where, orderBy: [{ createdAt: "desc" }, { deviceId: "asc" }], ...toSkipTake(q) }),
      db.device.count({ where }),
    ]);
    const vehicles = await vehiclesOfDevices(db, rows);
    return paged(
      rows.map((r) => ({
        id: r.id,
        deviceId: r.deviceId,
        simNo: r.simNo,
        deviceType: r.deviceType,
        imei: r.imei,
        status: statusOf(r.status),
        vehicleNo: vehicles.get(r.id)?.vehicleNo ?? "",
        assetId: r.assetId,
        customerName: vehicles.get(r.id)?.customerName ?? "",
        createdAt: r.createdAt.toISOString(),
      })),
      total,
      q,
    );
  },

  /** How many devices are in stock, installed and faulty (the numbers on top of the stock page). */
  async counts(db: AppDb): Promise<{ free: number; used: number; faulty: number }> {
    const [free, used, faulty] = await Promise.all([
      db.device.count({ where: { archived: false, status: "FREE" } }),
      db.device.count({ where: { archived: false, status: "USED" } }),
      db.device.count({ where: { archived: false, status: "FAULTY" } }),
    ]);
    return { free, used, faulty };
  },

  /**
   * The office marks a device In stock or Faulty. A faulty device is never offered for installation. An installed device
   * can be marked faulty (it stays on its vehicle until it is uninstalled, then stays faulty); it cannot be put "in
   * stock" by hand while it is installed: uninstall it instead.
   */
  async setStatus(db: AppDb, id: string, status: "FREE" | "FAULTY"): Promise<{ id: string; status: DeviceStatus }> {
    const row = await db.device.findFirst({ where: { id }, select: { id: true, status: true, installationId: true, assetId: true } });
    if (!row) throw new NotFoundError("Device", id);
    if (status === "FREE" && row.status === "USED") {
      const message = "This device is installed on a vehicle. Record an uninstallation to put it back in stock.";
      throw new BadRequestError(message, { status: [message] });
    }
    // A faulty device that is still on a vehicle keeps its link, so the vehicle still lists it.
    const stillOnVehicle = status === "FAULTY" && (row.status === "USED" || !!row.installationId || !!row.assetId);
    const updated = await db.device.update({
      where: { id },
      data: { status, ...(stillOnVehicle ? {} : { installationId: null, assetId: null }) },
      select: { id: true, status: true },
    });
    return { id: updated.id, status: statusOf(updated.status) };
  },

  async remove(db: AppDb, id: string) {
    const row = await db.device.findFirst({ where: { id }, select: { id: true } });
    if (!row) throw new NotFoundError("Device", id);
    await db.device.delete({ where: { id } });
  },

  /** The stock entry of a Device ID (capital letters ignored), or null when it is not in stock. */
  async lookup(db: AppDb, deviceId: string): Promise<DeviceLookup | null> {
    const wanted = deviceId.trim();
    if (!wanted) return null;
    const d = await db.device.findFirst({
      where: { deviceId: { equals: wanted, mode: "insensitive" } },
      orderBy: { createdAt: "desc" },
    });
    if (!d) return null;
    const vehicle = (await vehiclesOfDevices(db, [d])).get(d.id)?.vehicleNo ?? "";
    return {
      id: d.id,
      deviceId: d.deviceId,
      simNo: d.simNo,
      deviceType: d.deviceType,
      imei: d.imei,
      status: statusOf(d.status),
      vehicleNo: vehicle,
    };
  },

  /**
   * The stock for a technician's phone. A full copy sends the newest free devices (up to `PHONE_STOCK_MAX`); a later
   * sync sends only what changed since `from`: devices to add or update, and the ids of devices that are no longer free
   * (used or deleted) so the phone drops them.
   */
  async forPhone(db: AppDb, from: Date | null): Promise<{ upserts: DeviceChoice[]; removedIds: string[] }> {
    const choice = (d: { id: string; deviceId: string; simNo: string; deviceType: string; imei: string }): DeviceChoice => ({
      id: d.id,
      deviceId: d.deviceId,
      simNo: d.simNo,
      deviceType: d.deviceType,
      imei: d.imei,
    });
    if (!from) {
      const rows = await db.device.findMany({
        where: { status: "FREE" },
        orderBy: { createdAt: "desc" },
        take: PHONE_STOCK_MAX,
      });
      return { upserts: rows.map(choice), removedIds: [] };
    }
    // `deletedAt: undefined` keeps deleted rows in, so the phone hears about them.
    const changed = await db.device.findMany({
      where: { updatedAt: { gt: from }, deletedAt: undefined },
      take: PHONE_STOCK_MAX,
    });
    return {
      upserts: changed.filter((d) => d.status === "FREE" && !d.deletedAt).map(choice),
      removedIds: changed.filter((d) => d.status !== "FREE" || d.deletedAt).map((d) => d.id),
    };
  },
};
