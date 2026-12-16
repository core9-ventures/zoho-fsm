/**
 * Removal record type, the Device model / Device type dropdowns and the office-edited option lists.
 * Runs against the seeded dev database (Demo company) and removes what it creates.
 */
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { CurrentUser } from "@/lib/auth";
import { createDb, prismaBase, tenantContext, type AppDb } from "@/lib/db";
import { ConflictError } from "@/lib/errors";
import { permissionForApi } from "@/lib/permissions";
import { createDeviceOptionSchema, deviceOptionsService } from "@/modules/device-options";
import { createInstallationSchema, installationsService, INSTALLATION_CHECKLIST, KIND_LABEL, type InstallationInput } from "@/modules/installations";
import { removeInstallationLeftovers } from "./cleanup-installations";

const owner = new PrismaClient({ datasourceUrl: process.env.DIRECT_DATABASE_URL });
const stamp = Date.now().toString(36).toUpperCase();
const vehicle = `OP-${stamp}`;
const modelA = `Model A ${stamp}`;
const modelB = `Model B ${stamp}`;

let companyId: string;
let customerId: string;
let tech: CurrentUser;
let admin: CurrentUser;
let db: AppDb;
const ids: string[] = [];
let seq = 0;

const input = (over: Partial<Record<keyof InstallationInput, unknown>> = {}) =>
  createInstallationSchema.parse({
    customerId,
    vehicleNo: vehicle,
    deviceId: `DO-${stamp}-${++seq}`,
    simNo: `03${stamp.replace(/\D/g, "").slice(-5).padStart(5, "1")}${String(seq).padStart(4, "0")}`,
    imei: `6${stamp.replace(/\D/g, "").slice(-7).padStart(7, "1")}${String(seq).padStart(7, "0")}`,
    installDate: "2026-11-04",
    location: "Lahore",
    latitude: "",
    longitude: "",
    deviceType: "GPS tracker",
    hasTempSensor: false,
    checklist: [...INSTALLATION_CHECKLIST],
    notes: "",
    clientApprovedBy: "Test POC",
    city: "Lahore",
    fill: { lat: 31.5204, lng: 74.3587, accuracy: 20 },
    ...over,
  });

beforeAll(async () => {
  const a = await owner.user.findFirstOrThrow({ where: { email: "tech1@demo.local" } });
  companyId = a.companyId!;
  const mk = (u: typeof a) =>
    ({ id: u.id, role: u.role, customRoleId: null, customRoleName: null, permissions: [], companyId, fullName: u.fullName, email: u.email, via: "session" }) as CurrentUser;
  tech = mk(a);
  admin = mk(await owner.user.findFirstOrThrow({ where: { companyId, role: "ADMIN" } }));
  db = createDb(tenantContext(companyId, admin.id));
  customerId = (await owner.customer.findFirstOrThrow({ where: { companyId, deletedAt: null } })).id;
});

afterAll(async () => {
  await removeInstallationLeftovers(owner, ids);
  await owner.auditLog.deleteMany({ where: { entityId: { in: ids } } });
  await owner.installation.deleteMany({ where: { id: { in: ids } } });
  await owner.deviceOption.deleteMany({ where: { companyId, name: { contains: stamp } } });
  await owner.$disconnect();
  await prismaBase.$disconnect();
});

describe("Removal record type", () => {
  it("is a record type with its own label", () => {
    expect(KIND_LABEL.REMOVAL).toBe("Removal");
    expect(createInstallationSchema.safeParse(input({ kind: "REMOVAL" })).success).toBe(true);
  });

  it("takes the device off the vehicle like an uninstallation: back in stock, vehicle retired, no second removal", async () => {
    const fitted = input();
    ids.push((await installationsService.create(db, tech, fitted)).id);
    const dev = () => owner.device.findFirst({ where: { companyId, deviceId: fitted.deviceId } });
    expect((await dev())?.status).toBe("USED");

    ids.push((await installationsService.create(db, tech, input({ kind: "REMOVAL", deviceId: fitted.deviceId, simNo: "", imei: "" }))).id);
    expect((await dev())?.status).toBe("FREE");
    const asset = await owner.asset.findFirst({ where: { companyId, customerId, name: vehicle } });
    expect(asset?.status).toBe("RETIRED");

    // Removed already: another removal (or tampering) is refused for a technician; a new installation is allowed.
    await expect(
      installationsService.create(db, tech, input({ kind: "REMOVAL", deviceId: fitted.deviceId, simNo: "", imei: "" })),
    ).rejects.toBeInstanceOf(ConflictError);
    ids.push((await installationsService.create(db, tech, input({ deviceId: fitted.deviceId, simNo: fitted.simNo, imei: fitted.imei }))).id);
    expect((await dev())?.status).toBe("USED");
  });

  it("a removal list tab filters by kind", async () => {
    const list = await installationsService.list(db, admin, { page: 1, pageSize: 50, kind: "REMOVAL", search: vehicle });
    expect(list.items.length).toBeGreaterThan(0);
    expect(list.items.every((i) => i.kind === "REMOVAL")).toBe(true);
  });
});

describe("Device model and Device type on a record", () => {
  it("Device type is Core9 when none is sent, and any other value is kept", async () => {
    const a = await installationsService.create(db, tech, input());
    ids.push(a.id);
    expect((await installationsService.get(db, admin, a.id)).deviceBrand).toBe("Core9");

    const b = await installationsService.create(db, tech, input({ vehicleNo: `${vehicle}B`, deviceBrand: "Others" }));
    ids.push(b.id);
    expect((await installationsService.get(db, admin, b.id)).deviceBrand).toBe("Others");
  });

  it("a device model that is not on the list is still accepted (the list is an offer, not a rule)", async () => {
    const r = await installationsService.create(db, tech, input({ vehicleNo: `${vehicle}C`, deviceType: "9KGP" }));
    ids.push(r.id);
    expect((await installationsService.get(db, admin, r.id)).deviceType).toBe("9KGP");
  });
});

describe("office-edited option lists", () => {
  it("a company starts with the four models and Core9 / Others, Core9 first", async () => {
    const names = await deviceOptionsService.names(db, admin);
    for (const m of ["DMS camera", "GPS tracker", "Dashcam", "Temperature sensor kit"]) expect(names.models).toContain(m);
    expect(names.types.slice(0, 2)).toEqual(["Core9", "Others"]);
    expect(names.defaultType).toBe("Core9");
  });

  it("a company also starts with the cities of Pakistan, which the office can extend", async () => {
    const names = await deviceOptionsService.names(db, admin);
    for (const c of ["Lahore", "Karachi", "Islamabad", "Peshawar", "Quetta"]) expect(names.cities).toContain(c);
    const town = `Town ${Date.now().toString(36)}`;
    await deviceOptionsService.create(db, admin, createDeviceOptionSchema.parse({ group: "CITY", name: town }));
    expect((await deviceOptionsService.names(db, tech)).cities).toContain(town);
  });

  it("the office adds an entry; the same name (any capitals) is refused", async () => {
    const a = await deviceOptionsService.create(db, admin, createDeviceOptionSchema.parse({ group: "MODEL", name: modelA }));
    expect(a.isActive).toBe(true);
    expect((await deviceOptionsService.names(db, tech)).models).toContain(modelA);
    await expect(
      deviceOptionsService.create(db, admin, createDeviceOptionSchema.parse({ group: "MODEL", name: modelA.toLowerCase() })),
    ).rejects.toBeInstanceOf(ConflictError);
    // The same text in the other list is a different entry.
    await expect(
      deviceOptionsService.create(db, admin, createDeviceOptionSchema.parse({ group: "TYPE", name: modelA })),
    ).resolves.toBeTruthy();
  });

  it("a rename also changes the records that carry the old text", async () => {
    const entry = (await deviceOptionsService.listAll(db, admin)).models.find((m) => m.name === modelA)!;
    const rec = await installationsService.create(db, tech, input({ vehicleNo: `${vehicle}D`, deviceType: modelA }));
    ids.push(rec.id);
    await deviceOptionsService.update(db, { id: entry.id, name: modelB });
    expect((await installationsService.get(db, admin, rec.id)).deviceType).toBe(modelB);
    const names = await deviceOptionsService.names(db, tech);
    expect(names.models).toContain(modelB);
    expect(names.models).not.toContain(modelA);
  });

  it("a turned-off entry is no longer offered, and it can be turned on again", async () => {
    const entry = (await deviceOptionsService.listAll(db, admin)).models.find((m) => m.name === modelB)!;
    await deviceOptionsService.update(db, { id: entry.id, isActive: false });
    expect((await deviceOptionsService.names(db, tech)).models).not.toContain(modelB);
    expect((await deviceOptionsService.listAll(db, admin)).models.some((m) => m.name === modelB && !m.isActive)).toBe(true);
    await deviceOptionsService.update(db, { id: entry.id, isActive: true });
    expect((await deviceOptionsService.names(db, tech)).models).toContain(modelB);
  });

  it("the last entry that is on cannot be turned off", async () => {
    const types = (await deviceOptionsService.listAll(db, admin)).types;
    const extra = types.find((x) => x.name === modelA)!; // added above (same text in the other list)
    const rest = types.filter((x) => x.id !== extra.id && x.isActive);
    for (const o of rest) await deviceOptionsService.update(db, { id: o.id, isActive: false });
    await expect(deviceOptionsService.update(db, { id: extra.id, isActive: false })).rejects.toBeInstanceOf(ConflictError);
    for (const o of rest) await deviceOptionsService.update(db, { id: o.id, isActive: true });
  });

  it("the technician's form can read the lists, only the office can change them", () => {
    expect(permissionForApi("/api/v1/device-options", "GET")).toEqual(["devices:view", "installations:view", "field:view"]);
    expect(permissionForApi("/api/v1/device-options", "POST")).toBe("devices:create");
    expect(permissionForApi("/api/v1/device-options/abc", "PATCH")).toBe("devices:edit");
  });
});
