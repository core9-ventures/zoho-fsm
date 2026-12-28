/**
 * The phone app's DriveSense screens (Office › DriveSense): the same numbers and lists as the website, filters work,
 * and a vehicle or device outside the client is not found. Runs in the seeded Demo company and removes what it
 * creates.
 */
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ClientRef, CurrentUser } from "@/lib/ds/auth";
import { prismaBase } from "@/lib/db";
import { dashboard, device, deviceList, fleetList, inventory, serviceSummary, serviceVisits, vehicle } from "@/modules/ds/mobile";

const owner = new PrismaClient({ datasourceUrl: process.env.DIRECT_DATABASE_URL });
const stamp = Date.now().toString(36).toUpperCase();
const ON = `PH${stamp}1`;
const WAIT = `PH${stamp}2`;
const SERIAL = `S${stamp}`;
const STOCK = `T${stamp}`;

let customerId: string;
let user: CurrentUser;
const q = (o: Record<string, string> = {}) => new URLSearchParams(o);

beforeAll(async () => {
  const admin = await owner.user.findFirstOrThrow({ where: { email: "dispatcher@demo.local" } });
  const companyId = admin.companyId!;
  customerId = (await owner.customer.create({ data: { companyId, name: `Phone ${stamp}`, legacyId: `ph${stamp}` } })).id;
  const client = { id: customerId, key: `ph${stamp}`, companyId, name: `Phone ${stamp}`, shortName: null, timeZone: "Asia/Karachi", currency: "PKR" } as ClientRef;
  user = {
    id: admin.id,
    email: admin.email,
    fullName: admin.fullName,
    role: "SUPER_ADMIN",
    perms: ["create", "pics", "inventory", "approve", "export", "users"],
    readOnly: false,
    core9: true,
    client,
    clients: [client],
    fleets: null,
    viewFleets: [],
    fleetTree: [],
    fleetChoices: [],
    transporters: [],
    hiddenPages: [],
    hiddenFields: [],
    hiddenWidgets: [],
    fsm: { role: "ADMIN", customRoleId: null },
  } as unknown as CurrentUser;
  const base = { companyId, customerId };
  await owner.vehicle.create({ data: { ...base, code: ON, plate: ON, fleet: "Primary", transporter: "Alpha", inRegister: true } });
  await owner.vehicle.create({ data: { ...base, code: WAIT, plate: WAIT, fleet: "Secondary", transporter: "Beta", inRegister: true } });
  await owner.device.create({ data: { ...base, deviceId: SERIAL, simNo: "", imei: "", deviceType: "DSM", vid: ON, stage: "Installed" } });
  await owner.device.create({ data: { ...base, deviceId: STOCK, simNo: "", imei: "", deviceType: "DSM", stage: "Available" } });
  await owner.serviceRecord.create({
    data: { ...base, code: `R${stamp}`, vid: ON, plate: ON, module: "Installation", type: "New Installation", status: "Submitted", date: new Date("2026-01-05") },
  });
});

afterAll(async () => {
  const where = { customerId };
  await owner.auditLog.deleteMany({ where });
  await owner.serviceRecord.deleteMany({ where });
  await owner.device.deleteMany({ where });
  await owner.vehicle.deleteMany({ where });
  await owner.customer.delete({ where: { id: customerId } });
  await owner.$disconnect();
  await prismaBase.$disconnect();
});

describe("phone DriveSense screens", () => {
  it("lists the fleet with the website's filters", async () => {
    const all = await fleetList(user, q());
    expect(all.totalCount).toBe(2);
    expect(all.fleetTypes).toEqual(["Primary", "Secondary"]);
    const active = await fleetList(user, q({ status: "Active" }));
    expect(active.items.map((v) => v.plate)).toEqual([ON]);
    expect(active.items[0].devices).toEqual([SERIAL]);
    expect((await fleetList(user, q({ status: "Pending Installation" }))).items.map((v) => v.plate)).toEqual([WAIT]);
    expect((await fleetList(user, q({ search: "beta" }))).items.map((v) => v.plate)).toEqual([WAIT]);
    expect((await fleetList(user, q({ pageSize: "1", page: "2" }))).items).toHaveLength(1);
  });

  it("opens one vehicle with its devices and history", async () => {
    const v = await vehicle(user, ON);
    expect(v.fleetStatus).toBe("Active");
    expect(v.deviceList.map((d) => d.serial)).toEqual([SERIAL]);
    expect(v.events.length).toBeGreaterThan(0);
    await expect(vehicle(user, "NOT-HERE")).rejects.toThrow();
  });

  it("lists devices by stage and counts the inventory", async () => {
    expect((await deviceList(user, q({ stage: "Installed" }))).items.map((d) => [d.serial, d.plate])).toEqual([[SERIAL, ON]]);
    expect((await deviceList(user, q({ stage: "Available,Allocated,Repaired" }))).items.map((d) => d.serial)).toEqual([STOCK]);
    expect((await device(user, SERIAL)).plate).toBe(ON);
    const inv = await inventory(user);
    expect(inv.total).toBe(2);
    expect(Object.fromEntries(inv.cats.map((c) => [c.label, c.count]))).toMatchObject({ Installed: 1, Available: 1 });
  });

  it("gives the dashboard numbers and links to phone screens", async () => {
    const d = await dashboard(user);
    const all = [...d.main, ...d.more];
    expect(all.find((t) => t.key === "k_active")).toMatchObject({ value: 1, to: "/ds/fleet?status=Active" });
    expect(all.find((t) => t.key === "k_pending")?.value).toBe(1);
    expect(all.find((t) => t.key === "k_installed")?.value).toBe(1);
    // No service visits logged for this client: the service numbers stay out, as on the website.
    expect(all.some((t) => t.key === "k_svcq")).toBe(false);
    expect((await serviceSummary(user)).cases).toBe(0);
    expect((await serviceVisits(user, q())).totalCount).toBe(0);
  });
});
