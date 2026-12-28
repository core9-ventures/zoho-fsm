/**
 * Moving vehicles to another fleet or client: everything of the vehicle goes with it, what was invoiced stays, a
 * vehicle the new client already has is left alone, and an undo puts it all back.
 * Runs against the seeded dev database (Demo company) and removes what it creates.
 */
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ClientRef, CurrentUser } from "@/lib/ds/auth";
import { prismaBase } from "@/lib/db";
import { movesService } from "@/modules/ds/moves";

const owner = new PrismaClient({ datasourceUrl: process.env.DIRECT_DATABASE_URL });
const stamp = Date.now().toString(36).toUpperCase();
const CAR = `MV${stamp}1`;
const TWIN = `MV${stamp}2`;

let companyId: string;
let user: CurrentUser;
let from: string;
let to: string;
let car: string;
let twin: string;

const as = (client: string) => ({ ...user, client: user.clients.find((c) => c.id === client)! }) as CurrentUser;
const of = async (customerId: string) => ({
  vehicles: (await owner.vehicle.findMany({ where: { customerId }, orderBy: { code: "asc" } })).map((v) => `${v.code} ${v.fleet}`),
  devices: await owner.device.count({ where: { customerId } }),
  records: (await owner.serviceRecord.findMany({ where: { customerId }, orderBy: { code: "asc" } })).map((r) => r.code),
  tickets: await owner.ticket.count({ where: { customerId } }),
  moves: await owner.deviceMove.count({ where: { customerId } }),
});

beforeAll(async () => {
  const admin = await owner.user.findFirstOrThrow({ where: { email: "dispatcher@demo.local" } });
  companyId = admin.companyId!;
  const client = async (key: string) => (await owner.customer.create({ data: { companyId, name: `Move ${key} ${stamp}`, legacyId: `${key}${stamp}` } })).id;
  from = await client("a");
  to = await client("b");
  const ref = (id: string, key: string) =>
    ({ id, key: `${key}${stamp}`, companyId, name: `Move ${key}`, shortName: null, timeZone: "Asia/Karachi", currency: "PKR" }) as ClientRef;
  const clients = [ref(from, "a"), ref(to, "b")];
  user = { id: admin.id, fullName: admin.fullName, role: "SUPER_ADMIN", client: clients[0], clients, fleets: null, transporters: [], fsm: { role: "ADMIN", customRoleId: null } } as unknown as CurrentUser;
  const base = { companyId, customerId: from };
  car = (await owner.vehicle.create({ data: { ...base, code: CAR, plate: CAR, fleet: "POC", inRegister: true } })).id;
  twin = (await owner.vehicle.create({ data: { ...base, code: TWIN, plate: TWIN, fleet: "POC", inRegister: true } })).id;
  await owner.vehicle.create({ data: { companyId, customerId: to, code: TWIN, plate: TWIN, fleet: "Primary", inRegister: true } });
  await owner.device.create({ data: { ...base, deviceId: `D${stamp}`, simNo: "", imei: "", deviceType: "Test", vid: CAR } });
  await owner.serviceRecord.create({ data: { ...base, code: `R${stamp}`, vid: CAR, plate: CAR, module: "Service", type: "Service", status: "Submitted", date: new Date("2026-12-01") } });
});

afterAll(async () => {
  const where = { customerId: { in: [from, to] } };
  await owner.auditLog.deleteMany({ where });
  await owner.serviceRecord.deleteMany({ where });
  await owner.device.deleteMany({ where });
  await owner.vehicle.deleteMany({ where });
  await owner.customer.deleteMany({ where: { id: { in: [from, to] } } });
  await owner.$disconnect();
  await prismaBase.$disconnect();
});

describe("moving vehicles", () => {
  it("says what would happen without changing anything", async () => {
    const before = await of(from);
    const plan = await movesService.move(as(from), { ids: [car, twin], toClientId: to, fleet: "", reason: "" }, false);
    expect(plan).toMatchObject({ moved: 1, visits: 1, devices: 1, billed: 0 });
    expect(plan.skipped.map((s) => s.plate)).toEqual([TWIN]);
    expect(await of(from)).toEqual(before);
  });

  it("moves a vehicle with all it has to another client and back", async () => {
    const before = [await of(from), await of(to)];
    const { batch } = await movesService.move(as(from), { ids: [car, twin], toClientId: to, fleet: "Secondary", reason: "Test" }, true);
    expect(await of(from)).toMatchObject({ vehicles: [`${TWIN} POC`], devices: 0, records: [] });
    expect(await of(to)).toMatchObject({ vehicles: [`${CAR} Secondary`, `${TWIN} Primary`], devices: 1, records: [`R${stamp}`] });
    expect((await owner.vehicle.findUniqueOrThrow({ where: { id: car } })).extra).toMatchObject({ movedFrom: [`a${stamp}`], fleetMoved: true });
    expect((await movesService.recent(as(to)))[0]).toMatchObject({ batch, count: 1, undone: false });

    await movesService.undo(as(to), batch);
    expect([await of(from), await of(to)]).toEqual(before);
    expect((await movesService.recent(as(from)))[0]).toMatchObject({ batch, undone: true });
    await expect(movesService.undo(as(from), batch)).rejects.toThrow("already undone");
  });

  it("moves to another fleet of the same client", async () => {
    await movesService.move(as(from), { ids: [car], toClientId: from, fleet: "New fleet", reason: "" }, true);
    expect((await of(from)).vehicles).toContain(`${CAR} New fleet`);
    await expect(movesService.move(as(from), { ids: [car], toClientId: from, fleet: "", reason: "" }, true)).rejects.toThrow("another client");
  });

  it("is refused for people who do not run the whole client", async () => {
    const input = { ids: [car], toClientId: to, fleet: "", reason: "" };
    await expect(movesService.move({ ...as(from), fsm: { ...user.fsm, role: "DISPATCHER" } } as CurrentUser, input, true)).rejects.toThrow("Only an admin");
    await expect(movesService.move({ ...as(from), clients: [as(from).client] }, input, true)).rejects.toThrow("cannot open");
  });
});
