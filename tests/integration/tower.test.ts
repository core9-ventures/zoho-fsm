/**
 * Control tower: states, "no answer is not offline", alert points, out of use and one open follow-up per vehicle.
 * Runs in its own temporary company and removes what it creates.
 */
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { CurrentUser } from "@/lib/auth";
import { createDb, tenantContext, type AppDb } from "@/lib/db";
import type { NdDeviceReading } from "@/modules/nd";
import { ndSource } from "@/modules/nd/nd.data";
import { pkTimeAgo, vehicleKey } from "@/modules/nd/nd.source";
import { healthOf, inHealthTab, towerService } from "@/modules/tower";

const owner = new PrismaClient({ datasourceUrl: process.env.DIRECT_DATABASE_URL });
const stamp = Date.now().toString(36);
let companyId: string;
let db: AppDb;
let user: CurrentUser;
const ids: Record<string, string> = {};
const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000);

type Alert = Awaited<ReturnType<typeof ndSource.alertList>>[number];
const alert = (vehicleNo: string, alarmType: string, minutes: number) =>
  ({ alarmNo: `${vehicleNo}-${alarmType}`, vehicleNo, alarmType, name: null, at: pkTimeAgo(minutes), subType: null, location: null }) as Alert;
const answers = (map: Record<string, NdDeviceReading>, alerts: Alert[] | Error) => {
  vi.spyOn(ndSource, "deviceReadings").mockResolvedValue(new Map(Object.entries(map).map(([k, v]) => [vehicleKey(k), v])));
  const spy = vi.spyOn(ndSource, "alertList");
  if (alerts instanceof Error) spy.mockRejectedValue(alerts);
  else spy.mockResolvedValue(alerts);
};
const states = async () => Object.fromEntries((await towerService.health(db, user)).map((v) => [v.plate, v.state]));

beforeAll(async () => {
  companyId = (await owner.company.create({ data: { name: `Tower ${stamp}` } })).id;
  const u = await owner.user.create({ data: { companyId, fullName: "t", email: `t-${stamp}@test.local`, role: "ADMIN", passwordHash: "x" } });
  const c = await owner.customer.create({ data: { companyId, name: "Client", legacyId: `t${stamp}` } });
  for (const plate of ["ON-1", "OFF-2", "QUIET-3", "GONE-4", "FAIL-5", "OLD-6"]) {
    const v = await owner.vehicle.create({
      data: { companyId, customerId: c.id, code: plate, plate, inRegister: true, archived: plate === "OLD-6" },
    });
    ids[plate] = v.id;
  }
  db = createDb(tenantContext(companyId, u.id));
  user = { id: u.id, role: "ADMIN", companyId, fullName: "t", email: u.email, customRoleId: null, permissions: [] } as unknown as CurrentUser;
});
afterAll(async () => {
  vi.restoreAllMocks();
  await owner.vehicle.deleteMany({ where: { companyId } });
  await owner.customer.deleteMany({ where: { companyId } });
  await owner.auditLog.deleteMany({ where: { companyId } });
  await owner.user.deleteMany({ where: { companyId } });
  await owner.company.delete({ where: { id: companyId } });
  await owner.$disconnect();
});

const good: Record<string, NdDeviceReading> = {
  "ON-1": { state: "seen", at: hoursAgo(0.1) },
  "OFF-2": { state: "seen", at: hoursAgo(72) },
  "QUIET-3": { state: "seen", at: hoursAgo(1) },
  "GONE-4": { state: "not-found" },
  "FAIL-5": { state: "failed" },
};

describe("control tower", () => {
  it("sorts the vehicles, and no answer is never offline", async () => {
    answers(good, [
      alert("ON 1", "fatigueDriving", 20),
      alert("ON-1", "smoke", 30),
      alert("ON-1", "probeOcclusionAlarm", 40),
      alert("ON-1", "driverAnomaly", 5),
    ]);
    expect(await towerService.read(db, companyId)).toEqual({ vehicles: 5, noAnswer: 1, notFound: 1, alerts: 3, alertsFailed: 0 });
    expect(await states()).toEqual({ "ON-1": "WORKING", "OFF-2": "OFFLINE", "QUIET-3": "SILENT", "GONE-4": "NOT_FOUND", "FAIL-5": "WAITING" });
    const rows = await towerService.health(db, user);
    expect(rows.filter((r) => inHealthTab(r, "camera")).map((r) => r.plate)).toEqual(["ON-1"]);
    // The same alerts read again are not stored twice.
    expect((await towerService.read(db, companyId)).alerts).toBe(0);
  });

  it("reads a vehicle from its own database, and asks DriveSense only for the others", async () => {
    const other = await owner.vehicle.create({ data: { companyId, customerId: (await owner.vehicle.findFirstOrThrow({ where: { companyId } })).customerId, code: "DB-7", plate: "DB-7", inRegister: true } });
    answers({}, new Error("not asked"));
    const adms = {
      readings: new Map<string, NdDeviceReading>([["DB7", { state: "seen", at: hoursAgo(1), deviceId: "X7" }]]),
      alerts: new Map([["DB7", [{ alarmNo: "db-1", vehicleNo: "DB-7", alarmType: "smoke", at: pkTimeAgo(30), location: null }]]]),
      alertsUnread: new Set<string>(),
      hidden: new Map<string, Set<string>>(),
      failed: ["Magnum"],
    };
    expect(await towerService.read(db, companyId, adms)).toMatchObject({ vehicles: 6, alerts: 1, notFound: 0 });
    expect((await states())["DB-7"]).toBe("WORKING");
    // Unread alerts keep the time of the last good reading.
    const before = await owner.towerVehicle.findUniqueOrThrow({ where: { vehicleId: other.id } });
    await towerService.read(db, companyId, { ...adms, alerts: new Map(), alertsUnread: new Set(["DB7"]) });
    expect((await owner.towerVehicle.findUniqueOrThrow({ where: { vehicleId: other.id } })).alertsReadAt).toEqual(before.alertsReadAt);
    // Every database answered and none has the others.
    expect((await towerService.read(db, companyId, { ...adms, failed: [] })).notFound).toBe(5);
    // Hetu is asked first: its alerts count while the database is unread, and one hidden in DriveSense stays out.
    const fromHetu = (alarmNo: string) => ({ alarmNo, vehicleNo: "DB 7", alarmType: "smoke", at: pkTimeAgo(10), location: null, files: null });
    const unread = { ...adms, alerts: new Map(), alertsUnread: new Set(["DB7"]), hidden: new Map([["DB7", new Set(["h-2"])]]) };
    expect((await towerService.read(db, companyId, unread, async () => [fromHetu("h-1"), fromHetu("h-2")])).alerts).toBe(1);
    const read = async () => (await owner.towerVehicle.findUniqueOrThrow({ where: { vehicleId: other.id } })).alertsReadAt;
    const last = await read();
    // Hetu with nothing to say is no proof that there was no alert.
    await towerService.read(db, companyId, unread, async () => []);
    expect(await read()).toEqual(last);
    await owner.vehicle.delete({ where: { id: other.id } });
    answers(good, []);
    await towerService.read(db, companyId);
  });

  it("keeps the last known state when a reading fails, and failed alerts make nobody silent", async () => {
    answers({ "OFF-2": { state: "seen", at: hoursAgo(0.2) } }, new Error("down"));
    expect(await towerService.read(db, companyId)).toMatchObject({ noAnswer: 4, alertsFailed: 5 });
    expect(await states()).toMatchObject({ "ON-1": "WORKING", "QUIET-3": "SILENT", "GONE-4": "NOT_FOUND" });
    const row = { found: true, lastSeenAt: hoursAgo(1), lastAlertAt: null, checkedAt: new Date(), alertsReadAt: null, outAt: null };
    expect(healthOf(row)).toBe("WORKING");
    // Readings that stopped a week ago do not turn a vehicle offline.
    expect(healthOf({ ...row, lastSeenAt: hoursAgo(169), checkedAt: hoursAgo(168) })).toBe("WORKING");
  });

  it("takes a false alert out of the points, and the count equals the list", async () => {
    expect((await towerService.points(db)).get(ids["ON-1"])).toMatchObject({ points: 6, alerts: 2, high: 1 });
    const high = await towerService.alerts(db, user, { types: ["fatigueDriving"], status: "NEW", take: 10 });
    expect(high.total).toBe(1);
    expect(high.rows).toHaveLength(1);
    await towerService.review(db, user, { id: high.rows[0].id, status: "FALSE" });
    expect((await towerService.points(db)).get(ids["ON-1"])).toMatchObject({ points: 1, alerts: 1, high: 0 });
    expect(await db.auditLog.count({ where: { entityType: "TowerAlert", entityId: high.rows[0].id } })).toBe(1);
  });

  it("leaves a vehicle out of the counts until it is back in use", async () => {
    await towerService.takeOut(db, user, { vehicleId: ids["QUIET-3"], reason: "In workshop", until: "2027-01-05" });
    expect((await states())["QUIET-3"]).toBe("OUT");
    // A reading does not put it back.
    answers(good, []);
    await towerService.read(db, companyId);
    expect((await states())["QUIET-3"]).toBe("OUT");
    await towerService.backInUse(db, user, ids["QUIET-3"]);
    expect((await states())["QUIET-3"]).toBe("SILENT");
  });

  it("keeps one open follow-up per vehicle", async () => {
    const vehicleId = ids["ON-1"];
    const both = await Promise.allSettled([towerService.openCase(db, user, { vehicleId }), towerService.openCase(db, user, { vehicleId })]);
    expect(both.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    const [c] = await towerService.cases(db, user);
    await towerService.moveCase(db, user, { id: c.id, stage: "REPLIED" });
    await expect(towerService.moveCase(db, user, { id: c.id, stage: "SENT" })).rejects.toThrow(/past/);
    await towerService.moveCase(db, user, { id: c.id, stage: "CLOSED", outcome: "COACHED" });
    await towerService.openCase(db, user, { vehicleId });
    expect((await towerService.cases(db, user)).map((x) => x.stage)).toEqual(["OPENED", "CLOSED"]);
  });

  it("does not show another company's vehicles", async () => {
    const o = await owner.company.create({ data: { name: `Tower other ${stamp}` } });
    try {
      const odb = createDb(tenantContext(o.id, null));
      expect(await towerService.health(odb, { ...user, companyId: o.id })).toEqual([]);
      expect(await towerService.points(odb)).toEqual(new Map());
    } finally {
      await owner.company.delete({ where: { id: o.id } });
    }
  });
});
