/**
 * A finished installation shows its vehicle in Assets and links its device to it; a vehicle can carry several devices;
 * an uninstallation puts the device back in stock and retires the vehicle only when its last device is gone.
 * Runs against the seeded dev database (Demo company) and removes what it creates.
 */
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { CurrentUser } from "@/lib/auth";
import { createDb, prismaBase, tenantContext, type AppDb } from "@/lib/db";
import { BadRequestError, ConflictError } from "@/lib/errors";
import { assetListQuerySchema, assetsService } from "@/modules/assets";
import { devicesService } from "@/modules/devices";
import { createInstallationSchema, holdInstallationSchema, installationsService, INSTALLATION_CHECKLIST, type InstallationInput } from "@/modules/installations";

const owner = new PrismaClient({ datasourceUrl: process.env.DIRECT_DATABASE_URL });
const stamp = Date.now().toString(36).toUpperCase();
const vehicle = `AS-${stamp}`;

let companyId: string;
let customerId: string;
let tech: CurrentUser;
let db: AppDb;
const ids: string[] = [];
let seq = 0;

const input = (over: Partial<Record<keyof InstallationInput, unknown>> = {}) =>
  createInstallationSchema.parse({
    customerId,
    vehicleNo: vehicle,
    deviceId: `DA-${stamp}-${++seq}`,
    simNo: `03${stamp.replace(/\D/g, "").slice(-5).padStart(5, "1")}${String(seq).padStart(4, "0")}`,
    imei: `7${stamp.replace(/\D/g, "").slice(-7).padStart(7, "1")}${String(seq).padStart(7, "0")}`,
    installDate: "2026-11-04",
    location: "Lahore",
    latitude: "",
    longitude: "",
    deviceType: "DMS camera",
    hasTempSensor: false,
    checklist: [...INSTALLATION_CHECKLIST],
    notes: "",
    clientApprovedBy: "Test POC",
    city: "Lahore",
    fill: { lat: 31.5204, lng: 74.3587, accuracy: 20 },
    ...over,
  });

const devicesOf = (assetId: string) => owner.device.findMany({ where: { companyId, assetId }, orderBy: { deviceId: "asc" } });
const deviceRow = (deviceId: string) => owner.device.findFirst({ where: { companyId, deviceId } });
const assets = () => owner.asset.findMany({ where: { companyId, customerId, name: { contains: stamp } } });

beforeAll(async () => {
  const a = await owner.user.findFirstOrThrow({ where: { email: "tech1@demo.local" } });
  companyId = a.companyId!;
  tech = { id: a.id, role: a.role, customRoleId: null, customRoleName: null, permissions: [], companyId, fullName: a.fullName, email: a.email, via: "session" } as CurrentUser;
  db = createDb(tenantContext(companyId, a.id));
  customerId = (await owner.customer.findFirstOrThrow({ where: { companyId, deletedAt: null } })).id;
});

afterAll(async () => {
  await owner.asset.deleteMany({ where: { companyId, name: { contains: stamp } } });
  await owner.auditLog.deleteMany({ where: { entityId: { in: ids } } });
  await owner.device.deleteMany({ where: { companyId, deviceId: { contains: `-${stamp}-` } } });
  await owner.installation.deleteMany({ where: { id: { in: ids } } });
  await owner.$disconnect();
  await prismaBase.$disconnect();
});

describe("vehicles of installations in Assets", () => {
  it("a held record adds nothing; completing a new installation adds the vehicle", async () => {
    const held = await installationsService.hold(
      db,
      tech,
      holdInstallationSchema.parse({ ...input(), holdReason: "waiting for the customer" }),
    );
    ids.push(held.id);
    expect(await assets()).toHaveLength(0);

    const r = await installationsService.completeHeld(db, tech, held.id, input());
    expect(r.id).toBe(held.id);
    const [a] = await assets();
    expect(a.name).toBe(vehicle);
    expect(a.category).toBe("DMS camera");
    expect(a.status).toBe("ACTIVE");
    expect(a.serialNo).toBeNull();
    expect(a.imei).toMatch(/^\d{15}$/);
    // The device is listed and linked to the vehicle.
    const [d] = await devicesOf(a.id);
    expect(d.deviceId).toMatch(/^DA-/);
    expect(d.status).toBe("USED");
  });

  it("an uninstallation retires the asset, and installing again re-activates it without a duplicate or overwriting the office's edits", async () => {
    const [a] = await assets();
    await owner.asset.update({ where: { id: a.id }, data: { category: "Fleet camera", brand: "Teltonika" } });

    const [dev] = await devicesOf(a.id);
    ids.push((await installationsService.create(db, tech, input({ kind: "UNINSTALLATION", deviceId: dev.deviceId }))).id);
    expect((await assets())[0].status).toBe("RETIRED");
    // Straight back in stock, no vehicle.
    const back = await deviceRow(dev.deviceId);
    expect(back).toMatchObject({ status: "FREE", assetId: null, installationId: null });

    // The same vehicle typed differently (spaces, dash, case) is the same asset.
    ids.push((await installationsService.create(db, tech, input({ vehicleNo: ` as ${stamp.toLowerCase()} ` }))).id);
    const all = await assets();
    expect(all).toHaveLength(1);
    expect(all[0].status).toBe("ACTIVE");
    expect(all[0].category).toBe("Fleet camera");
    expect(all[0].brand).toBe("Teltonika");
  });

  it("a tampering record changes nothing", async () => {
    const before = (await assets())[0];
    const dev = (await devicesOf(before.id))[0];
    ids.push((await installationsService.create(db, tech, input({ kind: "TAMPERING", deviceId: dev.deviceId }))).id);
    const after = (await assets())[0];
    expect(after.status).toBe("ACTIVE");
    expect(after.updatedAt.getTime()).toBe(before.updatedAt.getTime());
  });
});

describe("several devices on one vehicle", () => {
  const car = `MD-${stamp}`;
  const mk = (deviceId: string, kind: string = "INSTALLATION") => input({ vehicleNo: car, deviceId, kind });
  const asset = async () => (await owner.asset.findMany({ where: { companyId, customerId, name: car } }))[0];

  it("a tracker and a dashcam share the vehicle; removing one keeps it active", async () => {
    ids.push((await installationsService.create(db, tech, mk(`TR-${stamp}-1`))).id);
    ids.push((await installationsService.create(db, tech, mk(`DC-${stamp}-1`))).id);
    const a = await asset();
    expect((await devicesOf(a.id)).map((d) => d.deviceId)).toEqual([`DC-${stamp}-1`, `TR-${stamp}-1`]);

    ids.push((await installationsService.create(db, tech, mk(`DC-${stamp}-1`, "UNINSTALLATION"))).id);
    expect((await asset()).status).toBe("ACTIVE");
    expect((await devicesOf(a.id)).map((d) => d.deviceId)).toEqual([`TR-${stamp}-1`]);
    expect(await deviceRow(`DC-${stamp}-1`)).toMatchObject({ status: "FREE", assetId: null });

    // The vehicle is not "uninstalled" while the tracker is on it, so the tracker can still be removed...
    // ...but the dashcam cannot be removed twice.
    await expect(installationsService.create(db, tech, mk(`DC-${stamp}-1`, "UNINSTALLATION"))).rejects.toMatchObject({
      code: "VEHICLE_UNINSTALLED",
    });
    ids.push((await installationsService.create(db, tech, mk(`TR-${stamp}-1`, "UNINSTALLATION"))).id);
    expect((await asset()).status).toBe("RETIRED");
    // Nothing is left on the vehicle: only a new installation can follow.
    await expect(installationsService.create(db, tech, mk(`TR-${stamp}-2`, "TAMPERING"))).rejects.toMatchObject({
      code: "VEHICLE_UNINSTALLED",
    });
  });

  it("a device freed from one vehicle can go on another", async () => {
    const other = `MX-${stamp}`;
    ids.push((await installationsService.create(db, tech, input({ vehicleNo: other, deviceId: `DC-${stamp}-1` }))).id);
    const x = (await owner.asset.findMany({ where: { companyId, customerId, name: other } }))[0];
    expect((await devicesOf(x.id)).map((d) => d.deviceId)).toEqual([`DC-${stamp}-1`]);
    await owner.asset.deleteMany({ where: { companyId, name: other } });
  });

  it("a faulty device is refused for a new installation until it is back in stock", async () => {
    const row = await deviceRow(`TR-${stamp}-1`);
    await devicesService.setStatus(db, row!.id, "FAULTY");
    await expect(installationsService.create(db, tech, mk(`TR-${stamp}-1`))).rejects.toBeInstanceOf(ConflictError);
    await devicesService.setStatus(db, row!.id, "FREE");
    ids.push((await installationsService.create(db, tech, mk(`TR-${stamp}-1`))).id);
    expect((await deviceRow(`TR-${stamp}-1`))?.status).toBe("USED");
    // An installed device cannot be put in stock by hand.
    await expect(devicesService.setStatus(db, row!.id, "FREE")).rejects.toBeInstanceOf(BadRequestError);
  });

  it("deleting the installation record frees its device and the vehicle's devices list follows", async () => {
    const id = (await installationsService.create(db, tech, mk(`DC-${stamp}-9`))).id;
    expect((await deviceRow(`DC-${stamp}-9`))?.status).toBe("USED");
    await installationsService.remove(db, id);
    expect(await deviceRow(`DC-${stamp}-9`)).toMatchObject({ status: "FREE", assetId: null });
  });

  it("the assets list shows each vehicle's devices and finds a vehicle by its Device ID or SIM", async () => {
    const dev = `SR-${stamp}-1`;
    const sim = `0399${stamp.replace(/\D/g, "").slice(-5).padStart(5, "7")}77`;
    ids.push((await installationsService.create(db, tech, input({ vehicleNo: `SV-${stamp}`, deviceId: dev, simNo: sim }))).id);
    const q = (search: string) => assetsService.list(db, assetListQuerySchema.parse({ search }), "Asia/Karachi");
    const byDevice = await q(dev);
    expect(byDevice.items.map((a) => a.name)).toEqual([`SV-${stamp}`]);
    expect(byDevice.items[0].devices).toMatchObject([{ deviceId: dev, deviceType: "DMS camera", simNo: sim, faulty: false }]);
    expect(byDevice.items[0].imei).toBe(byDevice.items[0].devices[0].imei);
    expect((await q(sim)).items.map((a) => a.name)).toEqual([`SV-${stamp}`]);
    await owner.asset.deleteMany({ where: { companyId, name: `SV-${stamp}` } });
  });
});
