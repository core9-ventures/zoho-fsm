/** With a client open, every list, count and export of the office holds only that client's rows. */
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, prismaBase, tenantContext } from "@/lib/db";
import { isSameClient } from "@/lib/ds/clients";

const owner = new PrismaClient({ datasourceUrl: process.env.DIRECT_DATABASE_URL });
const key = `oc${Date.now().toString(36)}`;
let companyId = "";
let userId = "";
const ids = { haq: "", magnum: "" };

beforeAll(async () => {
  const u = await owner.user.findFirstOrThrow({ where: { email: "admin@demo.local" } });
  companyId = u.companyId!;
  userId = u.id;
  for (const c of ["haq", "magnum"] as const) {
    ids[c] = (await owner.customer.create({ data: { companyId, name: `${key} ${c}` } })).id;
    const asset = await owner.asset.create({ data: { companyId, customerId: ids[c], name: `${key}-${c}` } });
    await owner.installation.create({ data: { companyId, customerId: ids[c], vehicleNo: `${key}-${c}`, deviceId: "1", installDate: new Date(), location: "x", deviceType: "x" } });
    const row = { companyId, simNo: "1", deviceType: "x", imei: "1" };
    await owner.device.createMany({ data: [{ ...row, deviceId: `${key}-${c}-own`, customerId: ids[c] }, { ...row, deviceId: `${key}-${c}-fitted`, assetId: asset.id }] });
    const job = await owner.workOrder.create({ data: { companyId, customerId: ids[c], number: `${key}-${c}`, title: key } as never });
    await owner.appointment.create({ data: { companyId, workOrderId: job.id, technicianId: userId, scheduledStart: new Date(), scheduledEnd: new Date() } });
  }
});

afterAll(async () => {
  const mine = { customerId: { in: Object.values(ids) } };
  await owner.device.deleteMany({ where: { deviceId: { startsWith: key } } });
  await owner.appointment.deleteMany({ where: { workOrder: mine } });
  for (const m of ["workOrder", "installation", "asset"] as const) await (owner[m] as typeof owner.asset).deleteMany({ where: mine });
  await owner.customer.deleteMany({ where: { id: { in: Object.values(ids) } } });
  await owner.$disconnect();
  await prismaBase.$disconnect();
});

describe("the open client", () => {
  const of = (...customers: string[]) => createDb(tenantContext(companyId, userId, customers));

  it("limits lists and counts to its own rows", async () => {
    const db = of(ids.haq);
    expect((await db.installation.findMany()).map((i) => i.vehicleNo)).toEqual([`${key}-haq`]);
    expect(await db.installation.count()).toBe(1);
    expect(await db.workOrder.count()).toBe(1);
    expect(await db.asset.count()).toBe(1);
    expect(await db.appointment.count()).toBe(1);
    expect(await db.customer.count()).toBe(1);
    expect((await db.device.findMany({ orderBy: { deviceId: "asc" } })).map((d) => d.deviceId)).toEqual([`${key}-haq-fitted`, `${key}-haq-own`]);
    const kinds = await db.installation.groupBy({ by: ["customerId"], _count: true });
    expect(kinds.map((k) => k.customerId)).toEqual([ids.haq]);
  });

  it("cannot be widened by the question, and keeps the question's own conditions", async () => {
    const db = of(ids.haq);
    expect(await db.installation.count({ where: { customerId: ids.magnum } })).toBe(0);
    expect(await db.installation.count({ where: { OR: [{ customerId: ids.magnum }, { vehicleNo: { startsWith: key } }] } })).toBe(1);
    expect(await db.installation.count({ where: { AND: { vehicleNo: "none" } } })).toBe(0);
  });

  it("reads several customers of one client together, and everything when no client is open", async () => {
    expect(await of(ids.haq, ids.magnum).installation.count({ where: { vehicleNo: { startsWith: key } } })).toBe(2);
    expect(await createDb(tenantContext(companyId, userId)).installation.count({ where: { vehicleNo: { startsWith: key } } })).toBe(2);
  });

  it("knows FSM's older customer of a client by its name", () => {
    const mg = { id: "1", key: "mg", name: "Magnum (Wall's) Pakistan", shortName: null };
    expect(isSameClient(mg, "Magnum")).toBe(true);
    expect(isSameClient(mg, "Magnum (Wall's) Pakistan")).toBe(true);
    expect(isSameClient({ id: "2", key: "haq", name: "Haq Transport Network" }, "Magnum")).toBe(false);
    expect(isSameClient(mg, "")).toBe(false);
  });
});
