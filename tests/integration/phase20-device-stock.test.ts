/**
 * Device stock: Excel upload (check, conflicts, import), lookup, the phone's copy, and how installations use the stock.
 * Needs the database (npm run db:setup).
 */
import { PrismaClient } from "@prisma/client";
import ExcelJS from "exceljs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { removeInstallationLeftovers } from "./cleanup-installations";
import type { CurrentUser } from "@/lib/auth";
import { createDb, prismaBase, tenantContext, type AppDb } from "@/lib/db";
import { BadRequestError, ConflictError } from "@/lib/errors";
import { devicesService, readSheet, sampleWorkbook } from "@/modules/devices";
import {
  INSTALLATION_CHECKLIST,
  createInstallationSchema,
  installationsService,
  type InstallationInput,
} from "@/modules/installations";

const owner = new PrismaClient({ datasourceUrl: process.env.DIRECT_DATABASE_URL });
const stamp = Date.now().toString(36).toUpperCase();
const tag = `T20-${stamp}`;

let companyId: string;
let customerId: string;
let dispatcher: CurrentUser;
let tech: CurrentUser;
let db: AppDb;
let dbT: AppDb;
const installationIds: string[] = [];

const asUser = (u: { id: string; role: string; companyId: string | null; fullName: string; email: string }) =>
  ({ id: u.id, role: u.role, customRoleId: null, customRoleName: null, permissions: [], companyId: u.companyId, fullName: u.fullName, email: u.email, via: "session" }) as CurrentUser;

let n = 0;
/** A unique, valid row. */
const row = (over: Partial<Record<"deviceId" | "simNo" | "deviceType" | "imei", string>> = {}) => {
  n++;
  const tail = `${Date.now() % 1_000_000}${n}`.padStart(8, "0").slice(-8);
  return {
    deviceId: `${tag}-${n}`,
    simNo: `03${String(Date.now() % 100_000).padStart(5, "0")}${String(n).padStart(4, "0")}`,
    deviceType: "DMS camera",
    imei: `7${tail}${String(n).padStart(6, "0")}`,
    ...over,
  };
};

async function xlsx(
  rows: Record<string, string>[],
  headers: string[] = ["Device ID", "SIM No", "Device Type", "IMEI"],
  keys: string[] = ["deviceId", "simNo", "deviceType", "imei"],
) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Devices");
  ws.addRow(headers);
  for (const r of rows) ws.addRow(keys.map((k) => r[k] ?? ""));
  return new File([Buffer.from(await wb.xlsx.writeBuffer())], "devices.xlsx");
}

const stockOf = (deviceId: string) => owner.device.findFirst({ where: { companyId, deviceId } });

const installInput = (over: Record<string, unknown> = {}) =>
  createInstallationSchema.parse({
    customerId,
    vehicleNo: `V20-${stamp}-${++n}`,
    deviceId: `${tag}-X${n}`,
    simNo: `0388${String(Date.now() % 10_000_000).padStart(7, "0")}`.slice(0, 11),
    imei: `6${String(Date.now() % 100_000_000).padStart(8, "0")}${String(n).padStart(6, "0")}`,
    installDate: "2026-12-09",
    location: "Lahore",
    latitude: "",
    longitude: "",
    deviceType: "DMS camera",
    hasTempSensor: false,
    checklist: [...INSTALLATION_CHECKLIST],
    notes: "",
    clientApprovedBy: "Test POC",
    city: "Lahore",
    fill: { lat: 31.5, lng: 74.3, accuracy: 10 },
    ...over,
  }) as InstallationInput;

async function save(input: InstallationInput) {
  const r = await installationsService.create(dbT, tech, input);
  installationIds.push(r.id);
  return r.id;
}

beforeAll(async () => {
  const d = await owner.user.findFirstOrThrow({ where: { email: "dispatcher@demo.local" } });
  const t = await owner.user.findFirstOrThrow({ where: { email: "tech1@demo.local" } });
  companyId = d.companyId!;
  dispatcher = asUser(d);
  tech = asUser(t);
  db = createDb(tenantContext(companyId, d.id));
  dbT = createDb(tenantContext(companyId, t.id));
  customerId = (await owner.customer.findFirstOrThrow({ where: { companyId, deletedAt: null } })).id;
});

afterAll(async () => {
  await owner.auditLog.deleteMany({ where: { entityId: { in: installationIds } } });
  await removeInstallationLeftovers(owner, installationIds);
  await owner.installation.deleteMany({ where: { id: { in: installationIds } } });
  await owner.device.deleteMany({ where: { companyId, deviceId: { startsWith: tag } } });
  await owner.$disconnect();
  await prismaBase.$disconnect();
});

describe("reading the Excel file", () => {
  it("the sample file has valid dummy rows", async () => {
    const rows = await readSheet(new Uint8Array(await sampleWorkbook()).buffer);
    expect(rows).toHaveLength(12);
    const preview = await devicesService.preview(db, new File([new Uint8Array(await sampleWorkbook())], "s.xlsx"));
    expect(preview.invalid).toEqual([]);
  });

  it("refuses a file without the right columns, without rows, or that is not Excel", async () => {
    await expect(devicesService.preview(db, await xlsx([row()], ["Device ID", "SIM", "Type", "Serial"], ["deviceId", "simNo", "deviceType", "imei"]))).rejects.toBeInstanceOf(BadRequestError);
    await expect(devicesService.preview(db, await xlsx([]))).rejects.toBeInstanceOf(BadRequestError);
    await expect(devicesService.preview(db, new File(["hello"], "x.xlsx"))).rejects.toBeInstanceOf(BadRequestError);
  });

  it("accepts a file of 5,000 devices and refuses 5,001", async () => {
    const many = (count: number) => Array.from({ length: count }, (_, i) => ({ deviceId: `${tag}-M${i}`, simNo: `0${3000000000 + i}`, deviceType: "Dashcam", imei: String(500000000000000 + i) }));
    const ok = await devicesService.preview(db, await xlsx(many(5000)));
    expect(ok.total).toBe(5000);
    await expect(devicesService.preview(db, await xlsx(many(5001)))).rejects.toBeInstanceOf(BadRequestError);
  });
});

describe("checking a file", () => {
  it("sorts rows into new, wrong, duplicated and conflicting", async () => {
    const stored = row();
    await devicesService.import(db, dispatcher, await xlsx([stored]), []);
    const fresh = row();
    const badImei = row({ imei: "123" });
    const ownType = row({ deviceType: "9KGP" }); // any model name is allowed
    const noType = row({ deviceType: "" });
    const badSim = row({ simNo: "12" });
    const twin = row();
    const sameAsStored = { ...stored };
    const differs = { ...stored, imei: row().imei };
    const simTaken = row({ simNo: stored.simNo });
    const preview = await devicesService.preview(db, await xlsx([fresh, badImei, ownType, noType, badSim, twin, { ...twin, deviceId: `${twin.deviceId}b` }, sameAsStored, simTaken]));
    expect(preview.newCount).toBe(3); // fresh + twin + the device with its own type
    expect(preview.unchangedCount).toBe(1);
    expect(preview.conflicts).toEqual([]);
    expect(preview.invalid.map((i) => i.deviceId).sort()).toEqual([badImei, noType, badSim, { deviceId: `${twin.deviceId}b` }, simTaken].map((r) => r.deviceId).sort());
    const withConflict = await devicesService.preview(db, await xlsx([differs]));
    expect(withConflict.conflicts).toHaveLength(1);
    expect(withConflict.conflicts[0]).toMatchObject({ deviceId: stored.deviceId, existing: { imei: stored.imei }, incoming: { imei: differs.imei } });
  });

  it("matches the device type and Device ID without caring about capital letters", async () => {
    const r = row({ deviceType: "gps TRACKER" });
    const p = await devicesService.preview(db, await xlsx([r]));
    expect(p.newCount).toBe(1);
    const saved = row();
    await devicesService.import(db, dispatcher, await xlsx([saved]), []);
    const again = await devicesService.preview(db, await xlsx([{ ...saved, deviceId: saved.deviceId.toLowerCase() }]));
    expect(again.unchangedCount).toBe(1);
  });
});

describe("importing", () => {
  it("adds new devices, keeps the old values of a conflict unless it is chosen, and reports", async () => {
    const a = row();
    const b = row();
    await devicesService.import(db, dispatcher, await xlsx([a, b]), []);
    const a2 = { ...a, deviceType: "Dashcam", imei: row().imei };
    const b2 = { ...b, deviceType: "GPS tracker", imei: row().imei };
    const c = row();
    const res = await devicesService.import(db, dispatcher, await xlsx([a2, b2, c]), [a.deviceId.toLowerCase()]);
    expect(res).toMatchObject({ added: 1, updated: 1, kept: 1, unchanged: 0 });
    expect(await stockOf(a.deviceId)).toMatchObject({ deviceType: "Dashcam", imei: a2.imei });
    expect(await stockOf(b.deviceId)).toMatchObject({ deviceType: "DMS camera", imei: b.imei });
    expect(await stockOf(c.deviceId)).toMatchObject({ status: "FREE" });
  });

  it("a second upload of the same file changes nothing", async () => {
    const r = row();
    const file = await xlsx([r]);
    await devicesService.import(db, dispatcher, file, []);
    expect(await devicesService.import(db, dispatcher, file, [])).toMatchObject({ added: 0, updated: 0, kept: 0, unchanged: 1 });
  });

  it("is kept apart per company: the list only shows this company", async () => {
    const r = row();
    await devicesService.import(db, dispatcher, await xlsx([r]), []);
    const list = await devicesService.list(db, { page: 1, pageSize: 20, search: r.deviceId });
    expect(list.items).toHaveLength(1);
    expect(list.items[0]).toMatchObject({ deviceId: r.deviceId, status: "FREE" });
  });
});

describe("lookup and the phone's copy", () => {
  it("finds a device by Device ID, ignoring capital letters, and says nothing for an unknown one", async () => {
    const r = row();
    await devicesService.import(db, dispatcher, await xlsx([r]), []);
    expect(await devicesService.lookup(dbT, r.deviceId.toLowerCase())).toMatchObject({ simNo: r.simNo, imei: r.imei, deviceType: "DMS camera", status: "FREE" });
    expect(await devicesService.lookup(dbT, `${tag}-NOPE`)).toBeNull();
  });

  it("a full copy has the free devices; a later one has changes and the ids that are no longer free", async () => {
    const r = row();
    await devicesService.import(db, dispatcher, await xlsx([r]), []);
    const full = await devicesService.forPhone(dbT, null);
    expect(full.upserts.some((d) => d.deviceId === r.deviceId)).toBe(true);
    expect(full.removedIds).toEqual([]);

    const since = new Date(Date.now() - 1000);
    const stock = (await stockOf(r.deviceId))!;
    await save(installInput({ deviceId: r.deviceId, simNo: r.simNo, imei: r.imei }));
    const delta = await devicesService.forPhone(dbT, since);
    expect(delta.removedIds).toContain(stock.id);
    expect(delta.upserts.some((d) => d.id === stock.id)).toBe(false);

    const gone = row();
    await devicesService.import(db, dispatcher, await xlsx([gone]), []);
    const goneId = (await stockOf(gone.deviceId))!.id;
    await devicesService.remove(db, goneId);
    const delta2 = await devicesService.forPhone(dbT, new Date(Date.now() - 1000));
    expect(delta2.removedIds).toContain(goneId);
  });
});

describe("installations and the stock", () => {
  it("a new installation uses the device and an uninstallation frees it again", async () => {
    const r = row();
    await devicesService.import(db, dispatcher, await xlsx([r]), []);
    const vehicle = `V20-${stamp}-USE`;
    const id = await save(installInput({ vehicleNo: vehicle, deviceId: r.deviceId, simNo: r.simNo, imei: r.imei }));
    expect(await stockOf(r.deviceId)).toMatchObject({ status: "USED", installationId: id });
    expect(await devicesService.lookup(dbT, r.deviceId)).toMatchObject({ status: "USED", vehicleNo: vehicle.toUpperCase() });

    // Installing the same device again is refused while it is on the vehicle.
    await expect(save(installInput({ deviceId: r.deviceId, simNo: r.simNo, imei: r.imei }))).rejects.toBeInstanceOf(ConflictError);

    await save(installInput({ vehicleNo: vehicle, kind: "UNINSTALLATION", deviceId: r.deviceId, customerId: "", simNo: "", imei: "", location: "", deviceType: "" }));
    expect(await stockOf(r.deviceId)).toMatchObject({ status: "FREE", installationId: null });

    // Free again: it can be installed on another vehicle (same SIM and IMEI too).
    await save(installInput({ deviceId: r.deviceId, simNo: r.simNo, imei: r.imei }));
    expect(await stockOf(r.deviceId)).toMatchObject({ status: "USED" });
  });

  it("a device that is not in stock can still be installed", async () => {
    await expect(save(installInput())).resolves.toBeTruthy();
  });

  it("deleting the record frees the device", async () => {
    const r = row();
    await devicesService.import(db, dispatcher, await xlsx([r]), []);
    const id = await save(installInput({ deviceId: r.deviceId, simNo: r.simNo, imei: r.imei }));
    expect((await stockOf(r.deviceId))?.status).toBe("USED");
    await installationsService.remove(db, id);
    expect((await stockOf(r.deviceId))?.status).toBe("FREE");
  });
});

describe("IMEI on the installation", () => {
  const bare = { vehicleNo: "AB-1", deviceId: "D-1", installDate: "2026-12-09", latitude: "", longitude: "", hasTempSensor: false, checklist: [], notes: "", clientApprovedBy: "Test POC", city: "Lahore", customerId: "", simNo: "", location: "", deviceType: "" };

  it("is required for a new installation", () => {
    const r = createInstallationSchema.safeParse({ ...bare, kind: "INSTALLATION" });
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues.map((i) => i.path[0])).toContain("imei");
  });

  it("is optional for an uninstallation and tampering, but must have 15 digits when given", () => {
    for (const kind of ["UNINSTALLATION", "TAMPERING"] as const) {
      expect(createInstallationSchema.safeParse({ ...bare, kind }).success).toBe(true);
      expect(createInstallationSchema.safeParse({ ...bare, kind, imei: "123" }).success).toBe(false);
      expect(createInstallationSchema.safeParse({ ...bare, kind, imei: "123456789012345" }).success).toBe(true);
    }
    expect(createInstallationSchema.safeParse({ ...bare, kind: "TAMPERING", imei: "12345678901234a" }).success).toBe(false);
  });

  it("is saved and shown on the record, and an installed IMEI cannot be used twice", async () => {
    const input = installInput();
    const id = await save(input);
    expect((await installationsService.get(dbT, tech, id)).imei).toBe(input.imei);
    await expect(save(installInput({ imei: input.imei }))).rejects.toBeInstanceOf(ConflictError);
  });
});
