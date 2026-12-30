/**
 * Planned visits: logged first, given to a technician after, by a person or by the Visits bot. Runs against the seeded
 * dev database (Demo company) and removes what it creates.
 */
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { CurrentUser } from "@/lib/auth";
import type { ClientRef, CurrentUser as DsUser } from "@/lib/ds/auth";
import { createDb, prismaBase, tenantContext } from "@/lib/db";
import { todayIn } from "@/lib/tz";
import { botsService } from "@/modules/bots";
import { loadFleet } from "@/modules/ds/fleet";
import { visitsService, type VisitContext } from "@/modules/visits";

const owner = new PrismaClient({ datasourceUrl: process.env.DIRECT_DATABASE_URL });
const stamp = Date.now().toString(36).toUpperCase();
const DAY = 86_400_000;
const TZ = "Asia/Karachi";
const dayIn = (days: number) => todayIn(TZ, new Date(Date.now() + days * DAY));
const tomorrow = dayIn(1);

let c: VisitContext;
let client: ClientRef;
let appTech: string;
let app2: string;
let dsTech: string;

const list = async (ctx = c) => visitsService.list(ctx, await loadFleet(ctx.ds));
const one = async (code: string) => (await list()).find((v) => v.code === code);
const log = (name: string, date = tomorrow, ctx = c) => visitsService.log(ctx, { vehicle: `${name}${stamp}`, type: "Service", date, note: "Camera loose" });
const told = (userId: string, title: string) => owner.notification.count({ where: { userId, title: { startsWith: title, contains: stamp } } });

beforeAll(async () => {
  const admin = await owner.user.findFirstOrThrow({ where: { email: "admin@demo.local" } });
  const companyId = admin.companyId!;
  const cust = await owner.customer.create({ data: { companyId, name: `Visits ${stamp}`, legacyId: `visits${stamp}` } });
  client = { id: cust.id, key: cust.legacyId!, companyId, name: cust.name, shortName: null, timeZone: TZ, currency: "PKR" };
  const user = { ...admin, companyId, role: "ADMIN", customRoleId: null, permissions: [] } as unknown as CurrentUser;
  const ds = {
    id: admin.id, email: admin.email, fullName: admin.fullName, role: "SUPER_ADMIN", perms: [], hiddenPages: [], hiddenFields: [], hiddenWidgets: [], readOnly: false,
    client, clients: [client], fleets: null, viewFleets: [], transporters: [], core9: true, fsm: user,
  } as unknown as DsUser;
  c = { db: createDb(tenantContext(companyId, admin.id)), user, ds };
  const person = async (role: "TECHNICIAN" | "STANDARD_USER", n: string, transporters: string[] = []) =>
    (
      await owner.user.create({
        data: {
          companyId, email: `v${n}${stamp}@core9.ai`.toLowerCase(), fullName: `${n} ${stamp}`, passwordHash: "x", role, transporters,
          technicianProfile: role === "TECHNICIAN" ? { create: { companyId, skills: [], workingDays: ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"] } } : undefined,
        },
      })
    ).id;
  appTech = await person("TECHNICIAN", "One");
  app2 = await person("TECHNICIAN", "Two", ["Somebody else"]);
  dsTech = await person("STANDARD_USER", "Three");
  for (const n of ["A", "B", "C", "D"])
    await owner.vehicle.create({ data: { companyId, customerId: client.id, code: `${n}${stamp}`, plate: `${n}-${stamp}`, transporter: `Trans ${stamp}`, fleet: "Primary", inRegister: true } });
});

afterAll(async () => {
  const where = { customerId: client.id };
  const of = { workOrderId: { in: (await owner.workOrder.findMany({ where, select: { id: true } })).map((w) => w.id) } };
  await owner.appointment.deleteMany({ where: of });
  await owner.workOrderStatusChange.deleteMany({ where: of });
  await owner.workOrder.deleteMany({ where });
  await owner.serviceRecord.deleteMany({ where });
  await owner.notification.deleteMany({ where: { OR: [{ userId: { in: [appTech, app2, dsTech] } }, { title: { contains: stamp } }] } });
  await owner.vehicle.deleteMany({ where });
  await owner.auditLog.deleteMany({ where });
  await owner.customer.deleteMany({ where: { id: client.id } });
  await owner.technicianProfile.deleteMany({ where: { userId: { in: [appTech, app2] } } });
  await owner.user.deleteMany({ where: { id: { in: [appTech, app2, dsTech] } } });
  await owner.$disconnect();
  await prismaBase.$disconnect();
});

describe("planned visits", () => {
  it("is logged without a technician and waits", async () => {
    const { code } = await log("A");
    expect(await one(code)).toMatchObject({ state: "WAITING", technician: null, job: null, date: tomorrow, note: "Camera loose", late: false });
    await expect(log("A")).rejects.toThrow("already has an open visit");
    await expect(log("B", dayIn(-1))).rejects.toThrow("today or a later day");
    await expect(log("NOSUCH")).rejects.toThrow("vehicle of this client");
  });

  it("becomes a job at that hour for the technician app, and moves with the visit", async () => {
    const { code } = (await list())[0];
    await visitsService.assign(c, { code, technicianId: appTech, date: tomorrow, time: "10:00" });
    const given = await one(code);
    expect(given).toMatchObject({ state: "GIVEN", technician: { id: appTech }, time: "10:00" });
    const job = await owner.workOrder.findUniqueOrThrow({ where: { id: given!.job!.id }, include: { appointments: true } });
    expect(job).toMatchObject({ title: `Service A-${stamp}`, status: "SCHEDULED", appointments: [{ technicianId: appTech, status: "SCHEDULED" }] });
    expect(await told(appTech, "Service:")).toBe(1);

    await expect(visitsService.assign(c, { code, technicianId: app2, date: tomorrow, time: "10:00" })).rejects.toThrow("does not work on this transporter");
    // Another hour keeps the same job; a DriveSense technician needs none.
    await visitsService.assign(c, { code, technicianId: appTech, date: tomorrow, time: "12:00" });
    expect((await one(code))!.job!.id).toBe(job.id);
    await visitsService.assign(c, { code, technicianId: dsTech, date: tomorrow, time: "12:00" });
    expect(await one(code)).toMatchObject({ state: "GIVEN", technician: { id: dsTech }, job: null });
    expect((await owner.workOrder.findUniqueOrThrow({ where: { id: job.id } })).status).toBe("CANCELLED");
    expect(await told(appTech, "No longer yours")).toBe(1);
  });

  it("follows the job: started, done, and never changed after that", async () => {
    const { code } = await log("B");
    await visitsService.assign(c, { code, technicianId: appTech, date: tomorrow, time: "14:00" });
    const id = (await one(code))!.job!.id;
    await owner.workOrder.update({ where: { id }, data: { status: "IN_PROGRESS" } });
    expect((await one(code))!.state).toBe("WORKING");
    await expect(visitsService.assign(c, { code, technicianId: dsTech, date: tomorrow, time: "14:00" })).rejects.toThrow("already started");
    await expect(visitsService.cancel(c, { code, reason: "Not needed" })).rejects.toThrow("already started");
    await owner.workOrder.update({ where: { id }, data: { status: "COMPLETED" } });
    expect((await one(code))!.state).toBe("DONE");
    const view = await botsService.view(c, "visits");
    expect(view?.tasks.find((t) => t.key === "finish")?.rows.map((r) => r.id)).toEqual([code]);
  });

  it("waits again when the job is cancelled on the board", async () => {
    const { code } = await log("C");
    await visitsService.assign(c, { code, technicianId: appTech, date: tomorrow, time: "16:00" });
    const id = (await one(code))!.job!.id;
    await owner.appointment.updateMany({ where: { workOrderId: id }, data: { status: "CANCELLED" } });
    await owner.workOrder.update({ where: { id }, data: { status: "CANCELLED" } });
    expect(await one(code)).toMatchObject({ state: "WAITING", technician: null });
  });

  it("lets the bot give what waits, from the planned day on, and only once", async () => {
    const far = dayIn(3);
    const { code } = await log("D", far);
    const task = (await botsService.view(c, "visits"))?.tasks.find((t) => t.key === "assign");
    const row = task!.rows.find((r) => r.id.startsWith(code))!;
    const [, tech, start] = row.id.split("|");
    // The demo company has technicians of its own; the one who does not work on this transporter is never suggested.
    expect(tech).toBeTruthy();
    expect(task!.rows.some((r) => r.id.includes(app2))).toBe(false);
    expect(start.slice(0, 10) >= far).toBe(true);
    const ids = task!.rows.map((r) => r.id);
    expect(ids).toHaveLength(2);
    expect(await botsService.run(c, { bot: "visits", task: "assign", act: "assign", ids })).toBe("2 visits given to a technician");
    expect((await one(code))!.state).toBe("GIVEN");
    await expect(botsService.run(c, { bot: "visits", task: "assign", act: "assign", ids })).rejects.toThrow("already done");
  });

  it("is cancelled with a reason, and the record is kept", async () => {
    const v = (await list()).find((x) => x.plate === `D-${stamp}`)!;
    await visitsService.cancel(c, { code: v.code, reason: "Vehicle sold" });
    expect(await one(v.code)).toBeUndefined();
    expect(await owner.serviceRecord.findFirstOrThrow({ where: { code: v.code } })).toMatchObject({ archived: true, archivedReason: "Visit cancelled: Vehicle sold" });
    expect(await told(v.technician!.id, "Cancelled:")).toBe(1);
  });

  it("lets a role without the dispatch right log, but not assign", async () => {
    const user = { ...c.user, role: "DISPATCHER", customRoleId: "x", permissions: ["dispatch:view"] } as unknown as CurrentUser;
    const some = { ...c, user };
    const { code } = await log("D", tomorrow, some);
    expect(await owner.notification.count({ where: { title: `Visit to assign: D-${stamp}` } })).toBeGreaterThan(0);
    await expect(visitsService.assign(some, { code, technicianId: appTech, date: tomorrow, time: "09:00" })).rejects.toThrow("cannot give visits");
    const client = { ...c, ds: { ...c.ds, core9: false } };
    await expect(log("C", tomorrow, client)).rejects.toThrow("cannot plan visits");
  });
});
