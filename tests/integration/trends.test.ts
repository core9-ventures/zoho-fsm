/**
 * Trend analysis: the days are stored once however often they are read, false alerts are taken off, and a vehicle that
 * was not read is left out instead of called safe. Runs in its own temporary company and removes what it creates.
 */
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { CurrentUser } from "@/lib/auth";
import { createDb, tenantContext, type AppDb } from "@/lib/db";
import { periodOf, towerService, trendsService } from "@/modules/tower";
import { saveDays, type Member } from "@/modules/tower/trends.collect";
import { dayText } from "@/modules/tower/trends.rules";
import type { DayCount } from "@/modules/tower/trends.source";

const owner = new PrismaClient({ datasourceUrl: process.env.DIRECT_DATABASE_URL });
const stamp = Date.now().toString(36);
const { from, to } = periodOf("30d", "", "");
let companyId: string;
let customerId: string;
let db: AppDb;
let user: CurrentUser;
const ids: Record<string, string> = {};

const count = (key: string, day: number, type: string, n: number): DayCount => ({ key, day: dayText(day), type, hours: Array.from({ length: 24 }, (_, h) => (h === 21 ? n : 0)) });
const members = (...plates: string[]): Member[] => plates.map((p) => ({ id: ids[p], key: p, plate: p, from: from - 30, to }));
const view = (group?: string) => trendsService.view(db, user, { customerId }, { from, to, by: "transporter", group });

beforeAll(async () => {
  companyId = (await owner.company.create({ data: { name: `Trends ${stamp}` } })).id;
  const u = await owner.user.create({ data: { companyId, fullName: "t", email: `tr-${stamp}@test.local`, role: "ADMIN", passwordHash: "x" } });
  customerId = (await owner.customer.create({ data: { companyId, name: "Client", legacyId: `tr${stamp}` } })).id;
  const add = async (plate: string, transporter: string, installed: number | null, online = true) => {
    const v = await owner.vehicle.create({
      data: { companyId, customerId, code: plate, plate, transporter, inRegister: true, installDate: installed === null ? null : new Date(dayText(installed)) },
    });
    ids[plate] = v.id;
    await owner.towerVehicle.create({ data: { companyId, vehicleId: v.id, lastSeenAt: online ? new Date() : null } });
  };
  await add("RISK1", "North", from - 100);
  await add("SAFE1", "South", from - 100);
  await add("NODATE", "South", null);
  await add("UNREAD", "South", from - 100, false);
  db = createDb(tenantContext(companyId, u.id));
  user = { id: u.id, role: "ADMIN", companyId, fullName: "t", email: u.email, customRoleId: null, permissions: [] } as unknown as CurrentUser;
});
afterAll(async () => {
  await owner.vehicle.deleteMany({ where: { companyId } });
  await owner.customer.deleteMany({ where: { companyId } });
  await owner.auditLog.deleteMany({ where: { companyId } });
  await owner.user.deleteMany({ where: { companyId } });
  await owner.company.delete({ where: { id: companyId } });
  await owner.$disconnect();
});

describe("trend analysis", () => {
  it("stores a day once, and a second reading replaces it", async () => {
    const m = members("RISK1", "SAFE1", "NODATE");
    await saveDays(db, companyId, m, to - 6, to, [count("RISK1", to - 1, "makeCalls", 90), count("RISK1", to - 1, "probeOcclusionAlarm", 4)]);
    await saveDays(db, companyId, m, to - 6, to, [count("RISK1", to - 1, "makeCalls", 40), count("RISK1", to - 1, "probeOcclusionAlarm", 4)]);
    const rows = await owner.alertDay.findMany({ where: { companyId }, orderBy: { type: "asc" } });
    expect(rows.map((r) => [r.type, r.count, r.hours[21]])).toEqual([["makeCalls", 40, 40], ["probeOcclusionAlarm", 4, 4]]);
  });

  it("counts, compares and leaves out what is not known", async () => {
    const v = await view();
    expect(v.t.vehicles.map((x) => [x.plate, x.n, x.band])).toEqual([["RISK1", 40, "Risky"], ["SAFE1", 0, "Compliant"]]);
    expect(v.missing).toEqual({ unread: 1, noStart: 1, growing: 0 });
    expect(v.hours.phone?.[21]).toBe(40);
    expect(v.priority.map((x) => [x.plate, x.priority, x.recent])).toEqual([["RISK1", "Critical", 40]]);
    expect((await view("South")).t.vehicles.map((x) => x.plate)).toEqual(["SAFE1"]);
  });

  it("counts a vehicle with alerts, also when its last contact is not known", async () => {
    await saveDays(db, companyId, members("UNREAD"), to - 6, to, [count("UNREAD", to - 2, "smoke", 3)]);
    const v = await view();
    expect(v.t.vehicles.find((x) => x.plate === "UNREAD")?.n).toBe(3);
    expect(v.missing.unread).toBe(0);
    await saveDays(db, companyId, members("UNREAD"), to - 6, to, []);
  });

  it("takes off alerts a person called false", async () => {
    await owner.towerAlert.create({ data: { companyId, vehicleId: ids.RISK1, alarmNo: "f1", type: "makeCalls", at: new Date(`${dayText(to - 1)}T21:10:00+05:00`), status: "FALSE" } });
    expect((await view()).t.n).toBe(39);
  });

  it("knows an open follow-up", async () => {
    await towerService.openCase(db, user, { vehicleId: ids.RISK1, note: "" });
    const v = await view();
    expect([v.open.has(ids.RISK1), v.follow.opened, v.follow.open]).toEqual([true, 1, 1]);
  });

  it("keeps another company out", async () => {
    const other = createDb(tenantContext("another-company", null));
    expect(await other.$rawInContext((tx) => tx.$queryRaw`SELECT 1 FROM "AlertDay" WHERE "companyId" = ${companyId}`)).toEqual([]);
    await expect(saveDays(other, companyId, members("SAFE1"), to, to, [count("SAFE1", to, "smoke", 1)])).rejects.toThrow();
  });
});
