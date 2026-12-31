/** Settings, Live functions: a paused function does not run. */
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { LIVE_FUNCTIONS } from "@/lib/live-functions";
import { isPaused, unlessPaused } from "@/lib/paused";
import { liveFunctionsService } from "@/modules/connections";

const owner = new PrismaClient({ datasourceUrl: process.env.DIRECT_DATABASE_URL });
const boss = { id: "u-live", role: "SUPER_ADMIN", customRoleId: null, companyId: null, fullName: "Live Tester" };
const key = "trends-read" as const;
let before: { key: string; changedBy: string; changedAt: Date } | null;

beforeAll(async () => {
  before = await owner.pausedFunction.findUnique({ where: { key } });
  await owner.pausedFunction.deleteMany({ where: { key } });
});
afterAll(async () => {
  await owner.pausedFunction.deleteMany({ where: { key } });
  if (before) await owner.pausedFunction.create({ data: before });
  await owner.auditLog.deleteMany({ where: { entityType: "LiveFunction", byName: boss.fullName } });
  await owner.$disconnect();
});

describe("live functions", () => {
  it("runs a function until it is paused, and again after Play", async () => {
    let runs = 0;
    const run = () => unlessPaused(key, async () => runs++);
    await run();
    await liveFunctionsService.set(boss, key, true);
    expect((await liveFunctionsService.list(boss)).find((f) => f.key === key)?.paused).toMatchObject({ by: "Live Tester" });
    expect(await isPaused(key)).toBe(true);
    await run();
    expect(runs).toBe(1);
    await liveFunctionsService.set(boss, key, false);
    await run();
    expect(runs).toBe(2);
    expect(await owner.auditLog.count({ where: { entityType: "LiveFunction", byName: boss.fullName } })).toBe(2);
  });

  it("is for super admins only", async () => {
    await expect(liveFunctionsService.set({ ...boss, role: "DISPATCHER" }, key, true)).rejects.toMatchObject({ status: 403 });
    await expect(liveFunctionsService.list({ ...boss, role: "DISPATCHER" })).rejects.toMatchObject({ status: 403 });
  });

  it("names every function once", () => {
    expect(new Set(LIVE_FUNCTIONS.map((f) => f.key)).size).toBe(LIVE_FUNCTIONS.length);
  });
});
