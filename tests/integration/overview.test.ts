/**
 * Module dashboards: the numbers match what was put in, an empty company gives zeros and no error, and a number whose
 * page is not in the person's menu is left out. Runs in its own temporary company and removes what it creates.
 */
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { CurrentUser } from "@/lib/auth";
import { createDb, tenantContext, type AppDb } from "@/lib/db";
import { dayRangeUtc, todayIn } from "@/lib/tz";
import { towerService } from "@/modules/tower";

const held: { db?: AppDb } = {};
vi.mock("@/lib/auth", () => ({ dbFor: () => held.db }));
vi.mock("@/lib/ds/auth", () => ({ dbFor: () => { throw new Error("no DriveSense user here"); }, getCurrentUser: async () => null }));

import { dashOf, type OverviewContext } from "@/modules/overview";
import { lastDays } from "@/modules/overview/overview.time";

const owner = new PrismaClient({ datasourceUrl: process.env.DIRECT_DATABASE_URL });
const stamp = Date.now().toString(36);
let companyId: string;
let user: CurrentUser;
const context = (open: OverviewContext["open"]): OverviewContext => ({ user, ds: null, open });
const values = async (key: string, open: OverviewContext["open"] = (h) => !h.startsWith("/ds/")) =>
  Object.fromEntries((await dashOf(key, context(open))).counters.map((c) => [c.label, c.value]));

beforeAll(async () => {
  companyId = (await owner.company.create({ data: { name: `Overview ${stamp}` } })).id;
  const u = await owner.user.create({ data: { companyId, fullName: "t", email: `o-${stamp}@test.local`, role: "ADMIN", passwordHash: "x" } });
  const c = await owner.customer.create({ data: { companyId, name: "Client", legacyId: `o${stamp}` } });
  held.db = createDb(tenantContext(companyId, u.id));
  user = { id: u.id, role: "ADMIN", companyId, fullName: "t", email: u.email, customRoleId: null, permissions: [] } as unknown as CurrentUser;
  const v = await owner.vehicle.create({ data: { companyId, customerId: c.id, code: "A-1", plate: "A-1", inRegister: true } });
  const today = dayRangeUtc(todayIn("Asia/Karachi"), "Asia/Karachi").start.getTime();
  const alert = (n: number, at: number, status = "NEW") => ({ companyId, vehicleId: v.id, alarmNo: `x${n}`, type: "100", at: new Date(at), status });
  const [type] = Object.keys((await import("@/modules/tower")).SAFETY_TYPES);
  await owner.towerAlert.createMany({
    // The first minute of today, the last minute of yesterday, a false one and one before the 14 days.
    data: [alert(1, today + 60_000), alert(2, today - 60_000), alert(3, today - 60_000, "FALSE"), alert(4, today - 20 * 86_400_000)].map((a) => ({ ...a, type })),
  });
});

afterAll(async () => {
  await owner.towerAlert.deleteMany({ where: { companyId } });
  await owner.vehicle.deleteMany({ where: { companyId } });
  await owner.customer.deleteMany({ where: { companyId } });
  await owner.auditLog.deleteMany({ where: { companyId } });
  await owner.user.deleteMany({ where: { companyId } });
  await owner.company.delete({ where: { id: companyId } });
  await owner.$disconnect();
});

describe("module dashboards", () => {
  it("counts alerts on the Pakistan day and leaves false ones out", async () => {
    const days = lastDays(todayIn("Asia/Karachi"), 14);
    const { types, perDay, points } = await towerService.alertCounts(held.db!, user, days);
    // The same points as on the Safety page.
    expect([...points.values()]).toEqual([...(await towerService.points(held.db!)).values()].map((p) => p.points));
    expect(types.map((t) => t.count)).toEqual([2]);
    expect(perDay.slice(-2)).toEqual([1, 1]);
    expect(perDay.reduce((s, n) => s + n, 0)).toBe(2);
  });

  it("opens every FieldServe dashboard in a company without data", async () => {
    for (const key of ["work/jobs", "tower/health", "tower/safety", "nd/testing", "nd/permanent", "nd/chat", "billing/billing", "billing/reports", "settings/users"])
      expect((await dashOf(key, context((h) => !h.startsWith("/ds/")))).counters.length, key).toBeGreaterThan(0);
  });

  it("shows the real counts", async () => {
    expect(await values("settings/users")).toMatchObject({ "Active people": 1, "Never signed in": 1 });
    expect(await values("tower/safety")).toMatchObject({ "High, not reviewed": 3, "Driving alerts": 4, "Vehicles with alerts": 1 });
  });

  it("leaves out numbers whose page is not in the menu", async () => {
    expect(await values("work/jobs", (h) => h === "/dispatch")).toEqual({ "Planned today": 0 });
    expect((await dashOf("work/jobs", context((h) => h === "/dispatch"))).list).toBeUndefined();
    expect(await values("billing/billing", () => false)).toEqual({});
  });
});
