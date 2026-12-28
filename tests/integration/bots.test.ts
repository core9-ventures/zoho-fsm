/**
 * The bots of the screens: what they find, and what one press does. Every bot is also pressed twice, because an old
 * screen must never send somebody a second time. Runs against the seeded dev database (Demo company) and removes what
 * it creates.
 */
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { CurrentUser } from "@/lib/auth";
import type { ClientRef, CurrentUser as DsUser } from "@/lib/ds/auth";
import { createDb, prismaBase, tenantContext } from "@/lib/db";
import { botReminders } from "@/modules/automation";
import { botsService, type BotKey } from "@/modules/bots";
import { INSTALLATION_SLOTS } from "@/modules/installations/installations.schema";

const owner = new PrismaClient({ datasourceUrl: process.env.DIRECT_DATABASE_URL });
const stamp = Date.now().toString(36).toUpperCase();
const DAY = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY);
const P = (name: string) => `${name}-${stamp}`;

let companyId: string;
let user: CurrentUser;
let ds: DsUser;
let client: ClientRef;
let techId: string;
let dsTechId: string;
let c: { db: ReturnType<typeof createDb>; user: CurrentUser; ds: DsUser | null };
const cars = new Map<string, string>();

const see = (bot: BotKey, ctx = c) => botsService.view(ctx, bot);
const task = async (bot: BotKey, key: string) => (await see(bot))?.tasks.find((t) => t.key === key);
/** The rows of a task that are about this test (the seeded company has work of its own). */
const mine = async (bot: BotKey, key: string) => (await task(bot, key))?.rows.filter((r) => JSON.stringify(r).includes(stamp)) ?? [];
const press = (bot: BotKey, key: string, act: string, ids: string[], ctx = c) => botsService.run(ctx, { bot, task: key, act, ids });
const job = (title: string) => owner.workOrder.findFirst({ where: { title, customerId: client.id } });

beforeAll(async () => {
  const admin = await owner.user.findFirstOrThrow({ where: { email: "admin@demo.local" } });
  companyId = admin.companyId!;
  const cust = await owner.customer.create({ data: { companyId, name: `Bots ${stamp}`, legacyId: `bots${stamp}` } });
  client = { id: cust.id, key: cust.legacyId!, companyId, name: cust.name, shortName: null, timeZone: "Asia/Karachi", currency: "PKR" };
  user = { ...admin, companyId, role: "ADMIN", customRoleId: null, permissions: [] } as unknown as CurrentUser;
  ds = {
    id: admin.id, email: admin.email, fullName: admin.fullName, role: "SUPER_ADMIN", perms: [], hiddenPages: [], hiddenFields: [], hiddenWidgets: [], readOnly: false,
    client, clients: [client], fleets: null, viewFleets: [], transporters: [], core9: true, fsm: user,
  } as unknown as DsUser;
  c = { db: createDb(tenantContext(companyId, admin.id)), user, ds };

  const person = (role: "TECHNICIAN" | "STANDARD_USER", email: string) =>
    owner.user.create({ data: { companyId, email, fullName: `${role} ${stamp}`, passwordHash: "x", role, technicianProfile: role === "TECHNICIAN" ? { create: { companyId, skills: [], workingDays: ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"] } } : undefined } });
  techId = (await person("TECHNICIAN", `t${stamp}@core9.ai`.toLowerCase())).id;
  dsTechId = (await person("STANDARD_USER", `s${stamp}@core9.ai`.toLowerCase())).id;

  const now = new Date();
  const car = async (name: string, more: { seen?: Date | null; device?: boolean; status?: string; inRegister?: boolean; alert?: Date } = {}) => {
    const v = await owner.vehicle.create({
      data: {
        companyId, customerId: client.id, code: `${name}${stamp}`, plate: P(name), transporter: `Trans ${stamp}`, fleet: "Primary", inRegister: more.inRegister ?? true, status: more.status, installDate: more.device ? new Date("2025-01-01") : null,
        ...(more.seen !== undefined && { tower: { create: { companyId, lastSeenAt: more.seen, lastAlertAt: more.alert ?? more.seen, checkedAt: now, alertsReadAt: now } } }),
      },
    });
    cars.set(name, v.id);
    if (more.device)
      await owner.device.create({ data: { companyId, customerId: client.id, deviceId: P(`D${name}`), simNo: "", imei: "", deviceType: "DriveSense Device", stage: "Installed", vid: v.code } });
    return v;
  };
  await car("REDO", { seen: ago(20), device: true });
  await car("LONG", { seen: ago(60), device: true });
  await car("SHORT", { seen: ago(5), device: true });
  await car("GOOD", { seen: now, device: true });
  await car("RISK", { seen: now, device: true });
  await car("EMPTY", {});
  await car("SEEN", { inRegister: false, status: "Not in device register" });
  // More than ten phone alerts a day over thirty days.
  await owner.towerAlert.createMany({
    data: Array.from({ length: 330 }, (_, i) => ({ companyId, vehicleId: cars.get("RISK")!, alarmNo: `${stamp}-${i}`, type: "makeCalls", at: ago(1 + (i % 25)), location: "" })),
  });
});

afterAll(async () => {
  const where = { customerId: client.id };
  const orders = (await owner.workOrder.findMany({ where: { OR: [where, { title: { contains: stamp } }] }, select: { id: true } })).map((w) => w.id);
  const of = { workOrderId: { in: orders } };
  await owner.invoiceLine.deleteMany({ where: { invoice: of } });
  await owner.invoice.deleteMany({ where: of });
  await owner.appointment.deleteMany({ where: of });
  await owner.workOrderStatusChange.deleteMany({ where: of });
  await owner.workOrderLine.deleteMany({ where: of });
  await owner.workOrder.deleteMany({ where: { id: { in: orders } } });
  await owner.serviceRequest.deleteMany({ where });
  await owner.attachment.deleteMany({ where: { fileName: { contains: stamp } } });
  await owner.installation.deleteMany({ where });
  await owner.deliveryNote.deleteMany({ where });
  await owner.serviceRecord.deleteMany({ where });
  await owner.ndFixedDevice.deleteMany({ where: { vehicleNo: { contains: stamp } } });
  await owner.towerCase.deleteMany({ where: { vehicle: where } });
  await owner.towerAlert.deleteMany({ where: { vehicle: where } });
  await owner.towerVehicle.deleteMany({ where: { vehicle: where } });
  await owner.notification.deleteMany({ where: { OR: [{ userId: { in: [techId, dsTechId] } }, { title: { startsWith: "Bots: " } }, { title: { contains: stamp } }] } });
  await owner.customerSetting.deleteMany({ where });
  await owner.deviceMove.deleteMany({ where });
  await owner.device.deleteMany({ where: { deviceId: { contains: stamp } } });
  await owner.vehicle.deleteMany({ where });
  await owner.asset.deleteMany({ where });
  await owner.auditLog.deleteMany({ where });
  await owner.customer.deleteMany({ where: { OR: [{ id: client.id }, { name: `Nestle ${stamp}` }] } });
  await owner.technicianProfile.deleteMany({ where: { userId: techId } });
  await owner.user.deleteMany({ where: { id: { in: [techId, dsTechId] } } });
  await owner.$disconnect();
  await prismaBase.$disconnect();
});

describe("Vehicle health and Safety bots", () => {
  it("sorts the offline vehicles by what they need, and writes one message per transporter", async () => {
    expect((await mine("health", "redo")).map((r) => r.cells[0])).toEqual([P("REDO")]);
    expect((await mine("health", "long")).map((r) => r.cells[0])).toEqual([P("LONG")]);
    const [ask] = await mine("health", "ask");
    expect(ask.copy).toContain(P("SHORT"));
    expect(ask.copy).not.toContain(P("REDO"));
  });

  it("makes one job for a vehicle, and refuses the second press", async () => {
    const id = cars.get("REDO")!;
    expect(await press("health", "redo", "job", [id])).toMatch(/^1 job made/);
    expect(await job(`Redo ${P("REDO")}`)).toMatchObject({ status: "NEW", priority: "HIGH" });
    expect(await mine("health", "redo")).toEqual([]);
    await expect(press("health", "redo", "job", [id])).rejects.toThrow("already done");
    // Not another button on it either, nor a vehicle that never needed one.
    await expect(press("health", "long", "job", [id, cars.get("GOOD")!])).rejects.toThrow("already done");
    expect(await owner.workOrder.count({ where: { customerId: client.id } })).toBe(1);
  });

  it("sends nobody out on an old reading", async () => {
    await owner.towerVehicle.updateMany({ where: { vehicle: { customerId: client.id } }, data: { checkedAt: ago(4) } });
    expect(await see("health")).toMatchObject({ tasks: [], line: expect.stringContaining("waits for a new one") });
    await owner.towerVehicle.updateMany({ where: { vehicle: { customerId: client.id } }, data: { checkedAt: new Date() } });
  });

  it("opens one follow-up for risky driving", async () => {
    const [risk] = await mine("safety", "risk");
    expect(risk.cells[0]).toBe(P("RISK"));
    await press("safety", "risk", "case", [risk.id]);
    expect(await owner.towerCase.count({ where: { vehicleId: cars.get("RISK") } })).toBe(1);
    expect(await mine("safety", "risk")).toEqual([]);
  });
});

describe("Dispatch and Requests bots", () => {
  it("gives the job to a technician in working hours, tells them, and does it once", async () => {
    const [row] = await mine("dispatch", "assign");
    const [id, tech, start] = row.id.split("|");
    expect(await press("dispatch", "assign", "assign", [row.id])).toBe("1 job given to a technician");
    expect((await owner.workOrder.findUniqueOrThrow({ where: { id } })).status).toBe("SCHEDULED");
    const visit = await owner.appointment.findFirstOrThrow({ where: { workOrderId: id } });
    expect(visit.technicianId).toBe(tech);
    expect(Number(start.slice(11, 13))).toBeGreaterThanOrEqual(6);
    expect(await owner.notification.count({ where: { userId: tech, link: `/my-jobs/${id}` } })).toBe(1);
    await owner.notification.deleteMany({ where: { link: `/my-jobs/${id}` } });
    await expect(press("dispatch", "assign", "assign", [row.id])).rejects.toThrow("already done");
  });

  it("plans a missed visit again", async () => {
    const wo = (await job(`Redo ${P("REDO")}`))!;
    await owner.appointment.updateMany({ where: { workOrderId: wo.id }, data: { technicianId: techId, scheduledStart: ago(2), scheduledEnd: new Date(ago(2).getTime() + 3_600_000) } });
    const [row] = await mine("dispatch", "late");
    await press("dispatch", "late", "assign", [row.id]);
    const visits = await owner.appointment.findMany({ where: { workOrderId: wo.id } });
    expect(visits).toHaveLength(1);
    expect(visits[0].scheduledStart.getTime()).toBeGreaterThan(Date.now());
    expect(visits[0].technicianId).toBe(techId);
  });

  it("turns a request into a work order, and holds back one that already has a job", async () => {
    const ask = (number: string, title: string) => owner.serviceRequest.create({ data: { companyId, number: `${number}${stamp}`, customerId: client.id, title, source: "PHONE" } });
    const fresh = await ask("SR-A", `Camera loose ${stamp}`);
    const double = await ask("SR-B", `Redo ${P("REDO")}`);
    expect((await mine("requests", "new")).map((r) => r.id)).toEqual([fresh.id]);
    expect((await mine("requests", "double")).map((r) => r.id)).toEqual([double.id]);
    await press("requests", "new", "convert", [fresh.id]);
    expect(await job(`Camera loose ${stamp}`)).toMatchObject({ requestId: fresh.id });
    await press("requests", "double", "cancel", [double.id]);
    expect((await owner.serviceRequest.findUniqueOrThrow({ where: { id: double.id } })).status).toBe("CANCELLED");
  });
});

describe("Installations bot", () => {
  let n = 0;
  const add = async (name: string, status: string, slots: readonly { key: string }[], more: object = {}) => {
    const r = await owner.installation.create({
      data: {
        companyId, customerId: client.id, vehicleNo: P(name), deviceId: `99${name}${stamp}`, simNo: `0399${Date.now().toString().slice(-6)}${n}`, imei: `35${Date.now()}${n++}`.slice(-15), installDate: new Date("2026-12-01"), location: "Yard", latitude: 31.52, longitude: 74.35,
        deviceType: "DriveSense Device", kind: "INSTALLATION", status, clientApprovedBy: "Ali", city: "Lahore", createdById: techId, checklist: [], ...more,
      },
    });
    if (slots.length)
      await owner.attachment.createMany({ data: slots.map((s) => ({ companyId, entityType: "INSTALLATION", entityId: r.id, fileName: `${stamp}.jpg`, storageKey: `${stamp}/${s.key}`, kind: "PHOTO" as const, slot: s.key })) });
    return r.id;
  };

  it("approves only complete records, and only for an admin", async () => {
    const good = await add("IGOOD", "IN_APPROVAL", INSTALLATION_SLOTS, { holdBy: "Office" });
    const bad = await add("IBAD", "IN_APPROVAL", INSTALLATION_SLOTS.slice(1), { holdBy: "Office", city: null });
    expect((await mine("installations", "ready")).map((r) => r.id)).toEqual([good]);
    const [wrong] = await mine("installations", "wrong");
    expect(wrong.cells.at(-1)).toBe("Missing photo Before: Front, no city");
    const dispatcher = { ...c, user: { ...user, role: "DISPATCHER" } as CurrentUser };
    await expect(press("installations", "ready", "approve", [good], dispatcher)).rejects.toThrow("cannot do this");
    // The bad one cannot slip through with the good one.
    await press("installations", "ready", "approve", [good, bad]);
    expect((await owner.installation.findUniqueOrThrow({ where: { id: good } })).status).toBe("COMPLETED");
    expect((await owner.installation.findUniqueOrThrow({ where: { id: bad } })).status).toBe("IN_APPROVAL");
    await press("installations", "wrong", "back", [bad]);
    expect(await owner.installation.findUniqueOrThrow({ where: { id: bad } })).toMatchObject({ status: "ON_HOLD", holdReason: "Missing photo Before: Front, no city" });
  });

  it("reminds the technician of a record that stays on hold", async () => {
    const id = await add("IHELD", "ON_HOLD", [], { holdAt: ago(5), holdReason: "Photos" });
    expect((await mine("installations", "held")).map((r) => r.id)).toEqual([id]);
    await press("installations", "held", "remind", [id]);
    expect(await owner.notification.count({ where: { userId: techId, link: `/new-installation/${id}` } })).toBe(1);
  });
});

describe("Service, Fleet and Billing bots", () => {
  const visit = (name: string, date: Date, more: object = {}) =>
    owner.serviceRecord.create({
      data: { companyId, customerId: client.id, code: `r${name}${stamp}`, type: "Service", module: "Service", vid: `${name}${stamp}`, plate: P(name), date, status: "Submitted", submittedAt: date, locked: true, techName: `STANDARD_USER ${stamp}`, ...more },
    });

  it("plans nothing while no visit is known, then gives the visit to the technician who knows the transporter", async () => {
    expect(await see("service")).toMatchObject({ line: expect.stringContaining("No service visit is recorded yet") });
    expect(await mine("service", "plan")).toEqual([]);
    await visit("GOOD", new Date());
    const rows = await mine("service", "plan");
    // GOOD is serviced; REDO already has a job.
    expect(rows.map((r) => r.cells[0]).sort()).toEqual([P("LONG"), P("RISK"), P("SHORT")]);
    const row = rows.find((r) => r.cells[0] === P("SHORT"))!;
    expect(row.id.split("|")[1]).toBe(dsTechId);
    await press("service", "plan", "plan", [row.id]);
    expect(await owner.serviceRecord.findFirstOrThrow({ where: { vid: `SHORT${stamp}` } })).toMatchObject({ status: "Scheduled", type: "Service", extra: { assignedTo: { id: dsTechId } } });
    await expect(press("service", "plan", "plan", [row.id])).rejects.toThrow("already done");
    // The other bots see it too: nobody is sent twice.
    expect((await task("health", "ask"))?.rows.some((r) => r.copy?.includes(P("SHORT"))) ?? false).toBe(false);
  });

  it("reminds of a visit left half done", async () => {
    const r = await visit("LONG", ago(3), { status: "In progress", submittedAt: null, locked: false, createdById: dsTechId });
    await owner.$executeRaw`UPDATE "ServiceRecord" SET "updatedAt" = ${ago(3)} WHERE "id" = ${r.id}`;
    const [row] = await mine("service", "poor");
    expect(row.id).toBe(r.code);
    await press("service", "poor", "remind", [row.id]);
    expect(await owner.notification.count({ where: { userId: dsTechId, title: { startsWith: "Please finish the visit" } } })).toBe(1);
  });

  it("makes the installation job and adds a visited vehicle to the register", async () => {
    const [empty] = await mine("fleet", "install");
    await press("fleet", "install", "job", [empty.id]);
    expect(await job(`Installation ${P("EMPTY")}`)).not.toBeNull();
    expect(await mine("fleet", "install")).toEqual([]);
    await visit("SEEN", ago(1));
    const [seen] = await mine("fleet", "unknown");
    await press("fleet", "unknown", "add", [seen.id]);
    expect(await owner.vehicle.findUniqueOrThrow({ where: { id: cars.get("SEEN") } })).toMatchObject({ inRegister: true, status: null });
  });

  it("marks only the visits with a challan as billed", async () => {
    await visit("RISK", new Date());
    await owner.deliveryNote.create({ data: { companyId, customerId: client.id, code: `dn${stamp}`, attachmentId: "x", recordCodes: [`rGOOD${stamp}`], vids: [`GOOD${stamp}`], files: [] } });
    const ready = await mine("billing", "now");
    expect(ready.map((r) => r.cells[0])).toEqual([P("GOOD")]);
    const open = await mine("billing", "challan");
    expect(open.map((r) => r.cells[0])).toContain(P("RISK"));
    expect(await press("billing", "now", "billed", [ready[0].id])).toBe("1 visit marked as billed");
    expect(await mine("billing", "now")).toEqual([]);
    expect((await mine("billing", "challan")).map((r) => r.cells[0])).toContain(P("RISK"));
  });
});

describe("Invoices and Device recovery bots", () => {
  it("makes a draft for a closed job, once", async () => {
    const line = { companyId, description: "Visit", qty: 1, unitPrice: 5000, taxPercent: 0, lineTotal: 5000, sortOrder: 1 };
    const wo = await owner.workOrder.create({ data: { companyId, number: `WO-${stamp}`, customerId: client.id, title: `Closed ${stamp}`, status: "CLOSED", completedAt: ago(3), lines: { create: line } } });
    expect((await mine("invoices", "draft")).map((r) => r.id)).toEqual([wo.id]);
    await press("invoices", "draft", "draft", [wo.id]);
    expect(await owner.invoice.findFirstOrThrow({ where: { workOrderId: wo.id } })).toMatchObject({ status: "DRAFT" });
    await expect(press("invoices", "draft", "draft", [wo.id])).rejects.toThrow("already done");
  });

  it("makes the job for a permanent device and starts its task", async () => {
    if (!(await owner.customer.findFirst({ where: { companyId, legacyId: "ne" } }))) await owner.customer.create({ data: { companyId, name: `Nestle ${stamp}`, legacyId: "ne" } });
    const d = await owner.ndFixedDevice.create({ data: { companyId, key: `k${stamp}`, vehicleNo: P("ND"), deviceId: `9${stamp}`, stage: "REDO", lastSeenAt: ago(12), tasks: { create: { companyId, kind: "REDO", offlineDays: 12 } } }, include: { tasks: true } });
    const [row] = await mine("nd", "redo");
    expect(row.id).toBe(d.tasks[0].id);
    await press("nd", "redo", "job", [row.id]);
    const made = await owner.workOrder.findFirstOrThrow({ where: { title: `Redo ${P("ND")}` } });
    expect(await owner.ndDeviceTask.findUniqueOrThrow({ where: { id: row.id } })).toMatchObject({ status: "STARTED", note: `Job ${made.number}` });
    expect(await mine("nd", "redo")).toEqual([]);
  });
});

describe("Who sees a bot", () => {
  it("shows a bot only with the right to its screen, and buttons only with the right to do it", async () => {
    // GOOD has no job yet: let it go offline.
    await owner.towerVehicle.updateMany({ where: { vehicleId: cars.get("GOOD") }, data: { lastSeenAt: ago(20), lastAlertAt: ago(20) } });
    expect((await mine("health", "redo")).map((r) => r.cells[0])).toEqual([P("GOOD")]);
    const custom = (permissions: string[]) => ({ ...c, user: { ...user, role: "DISPATCHER", customRoleId: "x", permissions } as unknown as CurrentUser });
    expect(await see("health", custom(["dispatch:view"]))).toBeNull();
    const looker = await see("health", custom(["tower:view"]));
    expect(looker?.tasks.length).toBeGreaterThan(0);
    expect(looker?.tasks.every((t) => !t.acts)).toBe(true);
    await expect(press("health", "redo", "job", [cars.get("GOOD")!], custom(["tower:view"]))).rejects.toThrow("cannot do this");
    const technician = { ...c, user: { ...user, role: "TECHNICIAN" } as CurrentUser };
    for (const bot of ["health", "safety", "dispatch", "requests", "installations", "service", "fleet", "billing", "invoices", "nd"] as const) expect(await see(bot, technician)).toBeNull();
  });

  it("reminds the office once a week of what waits", async () => {
    expect(await botReminders(c.db, companyId)).toBe(true);
    expect(await botReminders(c.db, companyId)).toBe(false);
  });
});
