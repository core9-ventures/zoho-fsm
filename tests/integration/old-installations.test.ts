/**
 * Old installations, typed in or imported: they fill the history and never change the device that is fitted today. Runs
 * against the seeded dev database (Demo company) and removes what it creates.
 */
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prismaBase } from "@/lib/db";
import type { ClientRef, CurrentUser } from "@/lib/ds/auth";
import { createDb, tenantContext } from "@/lib/ds/db";
import { runImport } from "@/modules/ds/bulk/bulk.service";
import { billingQuarters } from "@/modules/ds/dnotes/dnotes.rules";
import { loadFleet } from "@/modules/ds/fleet";
import { recordsService } from "@/modules/ds/records";

const owner = new PrismaClient({ datasourceUrl: process.env.DIRECT_DATABASE_URL });
const stamp = Date.now().toString(36).toUpperCase();
const [NOW, OLD, STOCK, NEW] = ["N", "O", "S", "W"].map((x) => `${x}${stamp}`);
let user: CurrentUser;
let client: ClientRef;
let db: ReturnType<typeof createDb>;
const car = (n: string) => `${n}${stamp}`;
const fitted = async (n: string) => (await loadFleet(user)).vmap[car(n)].devices.map((d) => d.serial);
const sheet = (...rows: string[]) =>
  new File([["Vehicle Number*,Activity Type*,Date*,Device Serial*,New Device Serial,Technician,Notes", ...rows].join("\n")], "old.csv", { type: "text/csv" });

beforeAll(async () => {
  const admin = await owner.user.findFirstOrThrow({ where: { email: "dispatcher@demo.local" } });
  const companyId = admin.companyId!;
  const c = await owner.customer.create({ data: { companyId, name: `OldInst ${stamp}`, legacyId: `oi${stamp}` } });
  client = { id: c.id, key: c.legacyId!, companyId, name: c.name, shortName: null, timeZone: "Asia/Karachi", currency: "PKR" };
  user = {
    id: admin.id, email: admin.email, fullName: admin.fullName, role: "SUPER_ADMIN", perms: ["pics", "create"], hiddenPages: [], hiddenFields: [], hiddenWidgets: [], readOnly: false,
    client, clients: [client], fleets: null, viewFleets: [], transporters: [], core9: true, fsm: { id: admin.id, companyId, role: "ADMIN", customRoleId: null },
  } as unknown as CurrentUser;
  db = createDb(tenantContext(client, admin.id, null));
  for (const n of ["A", "B", "C"]) await owner.vehicle.create({ data: { companyId, customerId: c.id, code: car(n), plate: `${n}-${stamp}`, status: "Active", inRegister: true } });
  const device = (deviceId: string, stage: string, vid: string | null) =>
    owner.device.create({ data: { companyId, customerId: c.id, deviceId, simNo: "", imei: "", deviceType: "DriveSense Device", stage, vid } });
  await device(NOW, "Installed", car("A"));
  await device(STOCK, "Available", null);
});

afterAll(async () => {
  const where = { customerId: client.id };
  await owner.deviceMove.deleteMany({ where });
  await owner.lifecycleEvent.deleteMany({ where });
  await owner.serviceRecord.deleteMany({ where });
  await owner.auditLog.deleteMany({ where });
  await owner.device.deleteMany({ where });
  await owner.vehicle.deleteMany({ where });
  await owner.customer.delete({ where: { id: client.id } });
  await owner.$disconnect();
  await prismaBase.$disconnect();
});

describe("old installations", () => {
  it("typed in: in the history, not on the vehicle, not in the bill", async () => {
    const input = { type: "New Installation", vid: car("A"), date: "2023-05-12", device: STOCK, newDevice: "", techName: "", notes: "" };
    const r = await recordsService.addOld(db, user, await loadFleet(user), input);
    const fleet = await loadFleet(user);
    expect(fleet.rByV[car("A")].map((x) => x.id)).toEqual([r.code]);
    expect(await fitted("A")).toEqual([NOW]);
    expect(fleet.dmap[STOCK].stage).toBe("Available");
    expect(fleet.vmap[car("A")].installDate).toBe("");
    expect(billingQuarters("installations", fleet.live, fleet.vmap)).toEqual([]);
    await expect(recordsService.addOld(db, user, fleet, input)).rejects.toThrow("already has this work");
    await expect(recordsService.addOld(db, user, fleet, { ...input, date: "2099-01-01" })).rejects.toThrow("still to come");
    await expect(recordsService.addOld(db, user, fleet, { ...input, date: "2023-02-31" })).rejects.toThrow("real date");
  });

  it("stays in the history when it is corrected", async () => {
    const r = (await loadFleet(user)).rByV[car("A")][0];
    await owner.serviceRecord.updateMany({ where: { code: r.id }, data: { correction: { reason: "Wrong technician" } } });
    expect(await recordsService.check(db, await loadFleet(user), r.id)).toEqual([]);
    await recordsService.submit(db, user, await loadFleet(user), r.id);
    expect(await fitted("A")).toEqual([NOW]);
  });

  it("imported: an old row does not touch a vehicle that has a device", async () => {
    const res = await runImport(user, "Installations", sheet(`A-${stamp},New Installation,2022-01-10,${OLD},,,`));
    expect(res).toMatchObject({ imported: 1, history: 1, failed: [] });
    expect(await fitted("A")).toEqual([NOW]);
  });

  it("imported: a first list still fits devices, oldest row first", async () => {
    const res = await runImport(user, "Installations", sheet(`B-${stamp},Device Replacement,2025-03-01,${OLD},${NEW},,`, `B-${stamp},New Installation,2024-01-10,${OLD},,,`));
    expect(res).toMatchObject({ imported: 2, history: 0, failed: [] });
    expect(await fitted("B")).toEqual([NEW]);
  });

  it("imported: an old row does not pull a device off the vehicle it is on now", async () => {
    const res = await runImport(user, "Installations", sheet(`C-${stamp},New Installation,2023-06-01,${NEW},,,`, `C-${stamp},Device Removal,2023-07-01,${NOW},,,`));
    expect(res).toMatchObject({ imported: 2, history: 2, failed: [] });
    expect([await fitted("A"), await fitted("B"), await fitted("C")]).toEqual([[NOW], [NEW], []]);
  });
});
