/**
 * Inventory bot: a list of devices sold to the client that are not in use. Reading it changes nothing; Approve sets the
 * owner and the place; a device on a vehicle is decided apart. Runs against the seeded dev database (Demo company) and
 * removes what it creates.
 */
import ExcelJS from "exceljs";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ClientRef, CurrentUser } from "@/lib/ds/auth";
import { prismaBase } from "@/lib/db";
import { createDb as fsmDb, tenantContext as fsmContext } from "@/lib/db";
import { createDb, tenantContext } from "@/lib/ds/db";
import { deviceListReminders } from "@/modules/automation";
import { canUseInventoryBot, inventoryBot } from "@/modules/ds/bots";

const owner = new PrismaClient({ datasourceUrl: process.env.DIRECT_DATABASE_URL });
const stamp = `${Date.now().toString(36).toUpperCase()}1`;
const S = (name: string) => `${name}-${stamp}`;

let user: CurrentUser;
let a: ClientRef;
let b: ClientRef;
let db: ReturnType<typeof createDb>;
const device = (serial: string) => owner.device.findFirstOrThrow({ where: { deviceId: S(serial) } });

async function upload(serials: string[]) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Sold");
  ws.addRow(["Serial No", "Sold date"]);
  for (const s of serials) ws.addRow([s, "2026-11-05"]);
  return inventoryBot.readList(user, db, new File([new Uint8Array(Buffer.from(await wb.xlsx.writeBuffer()))], "sold.xlsx"));
}

beforeAll(async () => {
  const admin = await owner.user.findFirstOrThrow({ where: { email: "dispatcher@demo.local" } });
  const companyId = admin.companyId!;
  const client = async (key: string): Promise<ClientRef> => {
    const c = await owner.customer.create({ data: { companyId, name: `Bot ${key} ${stamp}`, legacyId: `${key}${stamp}` } });
    return { id: c.id, key: c.legacyId!, companyId, name: c.name, shortName: null, timeZone: "Asia/Karachi", currency: "PKR" };
  };
  a = await client("ia");
  b = await client("ib");
  user = {
    id: admin.id, email: admin.email, fullName: admin.fullName, role: "SUPER_ADMIN", perms: [], hiddenPages: [], hiddenFields: [], hiddenWidgets: [], readOnly: false,
    client: a, clients: [a, b], fleets: null, viewFleets: [], transporters: [], core9: true, fsm: { id: admin.id, companyId, role: "ADMIN", customRoleId: null },
  } as unknown as CurrentUser;
  db = createDb(tenantContext(a, admin.id, null));
  const now = new Date();
  const car = async (name: string, status: string, lastSeenAt?: Date) =>
    owner.vehicle.create({
      data: {
        companyId, customerId: a.id, code: `${name}${stamp}`, plate: S(name), status, inRegister: true,
        ...(lastSeenAt && { tower: { create: { companyId, lastSeenAt, lastAlertAt: lastSeenAt, checkedAt: now, alertsReadAt: now } } }),
      },
    });
  const off = await car("OFF", "Active", new Date(now.getTime() - 20 * 86_400_000));
  const on = await car("ON", "Active", now);
  await car("WAIT", "Pending Installation");
  const add = (serial: string, customerId: string | null, more: object = {}) =>
    owner.device.create({ data: { companyId, customerId, deviceId: S(serial), simNo: "", imei: "", deviceType: "DriveSense Device", ...more } });
  await add("STORE", a.id, { stage: "Available", location: "Core9 store", ownership: "Core9-owned" });
  await add("STOCK", null);
  await add("USED", null, { status: "USED" });
  await add("OFFCAR", a.id, { stage: "Installed", vid: off.code, location: "Installed in vehicle", ownership: "Core9-owned" });
  await add("ONCAR", a.id, { stage: "Installed", vid: on.code, location: "Installed in vehicle", ownership: "Core9-owned" });
  await add("OTHER", b.id, { stage: "Available" });
  const far = await owner.vehicle.create({ data: { companyId, customerId: b.id, code: `FAR${stamp}`, plate: S("FAR"), status: "Active", inRegister: true } });
  await add("FARCAR", b.id, { stage: "Installed", vid: far.code });
  await add("GONE", a.id, { stage: "Removed", deviceType: "Fixed" });
});

afterAll(async () => {
  const where = { customerId: { in: [a.id, b.id] } };
  await owner.notification.deleteMany({ where: { title: { contains: stamp } } });
  await owner.auditLog.deleteMany({ where });
  await owner.customerSetting.deleteMany({ where });
  await owner.deviceMove.deleteMany({ where });
  await owner.device.deleteMany({ where: { deviceId: { endsWith: `-${stamp}` } } });
  await owner.vehicle.deleteMany({ where });
  await owner.customer.deleteMany({ where: { id: where.customerId } });
  await owner.$disconnect();
  await prismaBase.$disconnect();
});

describe("inventory bot: a list that says where each device is", () => {
  /** A title, two rows of column names and stray commas, as such lists come from an office. */
  async function status(rows: [string, string, string][]) {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Sheet1");
    ws.addRow(["Devices status"]);
    ws.addRow(["Vehicle NO", "Device ID", "Device Location"]);
    ws.addRow(["", "", "GPS"]);
    for (const [plate, serial, place] of rows) ws.addRow([plate, serial, place]);
    return inventoryBot.readList(user, db, new File([new Uint8Array(Buffer.from(await wb.xlsx.writeBuffer()))], "status.xlsx"));
  }
  const IN = "Installed in Vehicle";

  it("reads it and sorts by place", async () => {
    expect(await status([[S("ON"), `,${S("ONCAR")}`, IN], [S("ELSE"), S("OFFCAR"), IN], ["", `,${S("FARCAR")}`, "UL Inventory"], ["", S("NEW2"), IN]])).toMatchObject({ devices: 4 });
    const { list } = await inventoryBot.state(user, db);
    expect(list!.owner.map((r) => [r.serial, r.plate])).toEqual([[S("ONCAR"), S("ON")], [S("FARCAR"), S("FAR")]]);
    expect(list!.owner[1].why).toContain(b.name);
    expect(list!.check.map((r) => r.serial)).toEqual([S("OFFCAR"), S("NEW2")]);
    expect((await device("FARCAR")).ownership).toBeNull();
  });

  it("Approve changes the owner only, also at another client", async () => {
    await inventoryBot.decide(user, db, [S("ONCAR"), S("FARCAR"), S("OFFCAR")], "owner");
    expect(await device("ONCAR")).toMatchObject({ ownership: "Client-owned", stage: "Installed", vid: `ON${stamp}` });
    expect(await device("FARCAR")).toMatchObject({ ownership: `${a.name}-owned`, stage: "Installed", vid: `FAR${stamp}`, customerId: b.id });
    // Not approved: the list and the records disagree about it.
    expect((await device("OFFCAR")).ownership).toBe("Core9-owned");
    expect(await owner.auditLog.count({ where: { customerId: b.id, label: S("FARCAR") } })).toBe(1);
    await inventoryBot.decide(user, db, [S("OFFCAR"), S("NEW2")], "drop");
    await status([["", S("FARCAR"), "UL Inventory"]]);
    expect((await inventoryBot.state(user, db)).list).toMatchObject({ owner: [], right: 1 });
    await owner.device.update({ where: { id: (await device("ONCAR")).id }, data: { ownership: null } });
  });

  it("asks whose the devices without an owner are", async () => {
    expect((await inventoryBot.state(user, db)).noOwner).toEqual([{ serial: S("ONCAR"), plate: S("ON") }]);
    await inventoryBot.owners(user, db, [S("ONCAR"), S("FARCAR")], "core9");
    expect((await device("ONCAR")).ownership).toBe("Core9-owned");
    expect((await device("FARCAR")).ownership).toBe(`${a.name}-owned`);
    await expect(inventoryBot.owners(user, db, [S("ONCAR")], "client")).rejects.toThrow("already have an owner");
  });
});

describe("inventory bot", () => {
  it("is for Core9's office only", () => {
    expect(canUseInventoryBot(user)).toBe(true);
    expect(canUseInventoryBot({ ...user, core9: false })).toBe(false);
  });

  it("reads the list, sorts it, and changes nothing yet", async () => {
    const names = ["NEW", "STORE", "STOCK", "USED", "OFFCAR", "ONCAR", "OTHER"].map(S);
    expect(await upload([...names, S("NEW")])).toEqual({ devices: 7, leftOut: 1 });
    const { list } = await inventoryBot.state(user, db);
    expect(list!.ready.map((r) => [r.serial, r.step])).toEqual([[S("NEW"), "ADD"], [S("STORE"), "UPDATE"], [S("STOCK"), "TAKE"]]);
    expect(list!.off.map((r) => r.serial)).toEqual([S("OFFCAR")]);
    expect(list!.ask.map((r) => r.serial)).toEqual([S("ONCAR")]);
    expect(list!.check.map((r) => r.serial).sort()).toEqual([S("OTHER"), S("USED")]);
    expect((await device("STORE")).ownership).toBe("Core9-owned");
    expect(await owner.device.count({ where: { deviceId: S("NEW") } })).toBe(0);
  });

  it("asks instead when the last health reading is old", async () => {
    const read = (at: Date) => owner.towerVehicle.updateMany({ where: { vehicle: { plate: S("OFF") } }, data: { checkedAt: at } });
    await read(new Date(Date.now() - 5 * 86_400_000));
    const { list } = await inventoryBot.state(user, db);
    expect(list!.off).toEqual([]);
    expect(list!.ask.map((r) => r.serial)).toContain(S("OFFCAR"));
    await read(new Date());
  });

  it("reminds the office once a week while the list is open", async () => {
    const office = fsmDb(fsmContext(a.companyId, null));
    await deviceListReminders(office, a.companyId);
    await deviceListReminders(office, a.companyId);
    const staff = await owner.user.count({ where: { companyId: a.companyId, role: { in: ["ADMIN", "DISPATCHER"] }, isActive: true } });
    expect(await owner.notification.count({ where: { title: { contains: a.name } } })).toBe(staff);
  });

  it("Approve makes them the client's, in the client's store, and leaves the others alone", async () => {
    expect(await inventoryBot.approve(user, db)).toEqual({ done: 3, failed: [] });
    for (const s of ["NEW", "STORE", "STOCK"])
      expect(await device(s)).toMatchObject({ customerId: a.id, ownership: "Client-owned", location: `${a.name} store`, stage: "Available", status: "FREE", purchaseDate: new Date("2026-11-05") });
    expect(await device("ONCAR")).toMatchObject({ ownership: "Core9-owned", stage: "Installed" });
    expect((await device("USED")).customerId).toBeNull();
    expect((await device("OTHER")).customerId).toBe(b.id);
  });

  it("takes a device off an offline vehicle, and keeps one that is still in use", async () => {
    await inventoryBot.decide(user, db, [S("OFFCAR")], "off");
    await inventoryBot.decide(user, db, [S("ONCAR")], "keep");
    await inventoryBot.decide(user, db, [S("OTHER"), S("USED")], "drop");
    expect(await device("OFFCAR")).toMatchObject({ stage: "Available", vid: null, ownership: "Client-owned", location: `${a.name} store` });
    expect(await device("ONCAR")).toMatchObject({ stage: "Installed", vid: `ON${stamp}`, ownership: "Client-owned" });
    expect((await device("OTHER")).customerId).toBe(b.id);
    expect(await owner.deviceMove.count({ where: { serial: S("OFFCAR") } })).toBe(1);
    expect((await inventoryBot.state(user, db)).list).toBeNull();
  });

  it("asks about a removed device once, and counts it as a spare when it works", async () => {
    const before = await inventoryBot.state(user, db);
    expect(before.removed.map((d) => d.serial)).toEqual([S("GONE")]);
    await inventoryBot.sort(user, db, [S("GONE")], "Available");
    const after = await inventoryBot.state(user, db);
    expect(after.removed).toEqual([]);
    expect(after.otherSpares).toBe(before.otherSpares + 1);
    await expect(inventoryBot.sort(user, db, [S("GONE")], "Awaiting Repair")).rejects.toThrow("already sorted");
  });

  it("offers spares to the vehicles that wait, also the one that just lost its device, and reserves each once", async () => {
    const { matches, waiting } = await inventoryBot.state(user, db);
    expect(waiting).toBe(2);
    expect(matches).toMatchObject([{ plate: S("OFF"), own: true }, { plate: S("WAIT"), own: true }]);
    await inventoryBot.reserve(user, db, matches[0].serial, matches[0].vid);
    await expect(inventoryBot.reserve(user, db, matches[1].serial, matches[0].vid)).rejects.toThrow("has a device now");
    await expect(inventoryBot.reserve(user, db, matches[0].serial, matches[0].vid)).rejects.toThrow("not a spare");
    expect((await inventoryBot.state(user, db)).waiting).toBe(1);
  });
});
