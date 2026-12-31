/** The camera bot with made-up pictures and a made-up AI, in its own temporary company. */
import { PrismaClient } from "@prisma/client";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { CurrentUser } from "@/lib/auth";
import { createDb, tenantContext, type AppDb } from "@/lib/db";
import { deleteStoredFile } from "@/lib/storage";
import { cameraService, firstLiveFrame, inHealthTab, runCameraBot, towerService, type CameraDeps } from "@/modules/tower";

const owner = new PrismaClient({ datasourceUrl: process.env.DIRECT_DATABASE_URL });
let companyId: string;
let db: AppDb;
let user: CurrentUser;
let deps: CameraDeps;
const looked: string[] = [];
let down = false;
let noLive = false;
const day1 = new Date("2027-01-04T05:00:00Z"); // 10:00 in Karachi
const day2 = new Date("2027-01-05T05:00:00Z");
const row = (plate: string) => owner.towerVehicle.findFirstOrThrow({ where: { companyId, vehicle: { plate } }, include: { vehicle: { include: { cameraChecks: true } } } });
const inTab = async () => (await towerService.health(db, user)).filter((r) => inHealthTab(r, "view")).map((r) => r.plate);

beforeAll(async () => {
  companyId = (await owner.company.create({ data: { name: `Cam ${Date.now()}` } })).id;
  const u = await owner.user.create({ data: { companyId, fullName: "t", email: `c-${Date.now()}@test.local`, role: "ADMIN", passwordHash: "x" } });
  user = { id: u.id, role: "ADMIN", companyId, fullName: "t", customRoleId: null, permissions: [] } as unknown as CurrentUser;
  db = createDb(tenantContext(companyId, u.id));
  for (const [client, plate, seen] of [["A", "CAM-1", day1], ["A", "CAM-2", new Date("2026-12-01")], ["B", "CAM-3", day1]] as const) {
    const c = (await owner.customer.findFirst({ where: { companyId, name: client } })) ?? (await owner.customer.create({ data: { companyId, name: client } }));
    const v = await owner.vehicle.create({ data: { companyId, customerId: c.id, code: plate, plate, inRegister: true } });
    await owner.towerVehicle.create({ data: { companyId, vehicleId: v.id, lastSeenAt: seen, checkedAt: day1 } });
  }
  const picture = await sharp({ create: { width: 64, height: 48, channels: 3, background: "#456" } }).jpeg().toBuffer();
  deps = {
    shots: async () => new Map([["CAM1", [{ channel: 1, at: "2027-01-04 09:00:00", path: "a.jpg", video: false }]]]),
    alert: async (s) => s.map((x) => ({ channel: x.channel, at: day1, source: "ALERT" as const, pictures: [picture] })),
    live: async (plate) => {
      looked.push(plate);
      return noLive ? [] : [{ channel: 1, at: day1, source: "LIVE" as const, pictures: [picture] }];
    },
    look: async () => {
      if (down) throw new Error("away");
      return { view: "road", state: "MISALIGNED", reason: "Mostly sky." };
    },
  };
});
afterAll(async () => {
  for (const c of await owner.cameraCheck.findMany({ where: { companyId } })) if (c.picture) await deleteStoredFile(c.picture);
  await owner.vehicle.deleteMany({ where: { companyId } });
  await owner.customer.deleteMany({ where: { companyId } });
  await owner.auditLog.deleteMany({ where: { companyId } });
  await owner.user.deleteMany({ where: { companyId } });
  await owner.company.delete({ where: { id: companyId } });
  await owner.$disconnect();
});

describe("camera bot", () => {
  it("does nothing before seven, and marks no vehicle as checked while the AI is away", async () => {
    expect(await runCameraBot(new Date("2027-01-04T01:00:00Z"), deps, companyId)).toBe(0);
    down = true;
    expect(await runCameraBot(new Date(day1.getTime() - 4 * 3_600_000 + 1), deps, companyId)).toBe(0);
    down = false;
    expect(await row("CAM-1")).toMatchObject({ cameraDay: null });
  });

  it("looks at every vehicle of every client once a day, with a live picture when it is online", async () => {
    looked.length = 0;
    await owner.towerVehicle.updateMany({ where: { companyId }, data: { cameraTriedAt: null } });
    expect(await runCameraBot(day1, deps, companyId)).toBe(2);
    expect(looked.sort()).toEqual(["CAM-1", "CAM-3"]);
    expect((await row("CAM-1")).vehicle.cameraChecks).toMatchObject([{ channel: 1, source: "LIVE" }]);
    expect(await runCameraBot(new Date(day1.getTime() + 60_000), deps, companyId)).toBe(0);
    expect((await row("CAM-1")).cameraDay).toBe("2027-01-04");
    expect(await row("CAM-2")).toMatchObject({ cameraDay: null, cameraNote: expect.stringContaining("Offline") });
    expect(await inTab()).toEqual(["CAM-1", "CAM-3"]);
  });

  it("drops a finding that a person calls wrong, and keeps it dropped the next day", async () => {
    const [c] = (await row("CAM-1")).vehicle.cameraChecks;
    expect((await cameraService.picture(db, c.id)).length).toBeGreaterThan(100);
    await cameraService.review(db, user, { id: c.id, review: "WRONG" });
    expect(await inTab()).toEqual(["CAM-3"]);
    await owner.towerVehicle.updateMany({ where: { companyId }, data: { lastSeenAt: day2 } });
    expect(await runCameraBot(day2, deps, companyId)).toBe(3);
    const after = (await row("CAM-1")).vehicle.cameraChecks[0];
    expect(after).toMatchObject({ review: "WRONG", since: c.since });
    expect(after.checkedAt.getTime()).toBeGreaterThanOrEqual(c.checkedAt.getTime());
    expect(await inTab()).toEqual(["CAM-2", "CAM-3"]);
  });

  it("opens no live camera while the live pictures are paused", async () => {
    looked.length = 0;
    const day = new Date("2027-01-07T05:00:00Z");
    await owner.towerVehicle.updateMany({ where: { companyId }, data: { lastSeenAt: day } });
    expect(await runCameraBot(day, { ...deps, livePaused: async () => true }, companyId)).toBe(1);
    expect(looked).toEqual([]);
    expect(await row("CAM-3")).toMatchObject({ cameraNote: expect.stringContaining("paused") });
    await owner.towerVehicle.updateMany({ where: { companyId }, data: { cameraTriedAt: null } });
  });

  it("uses the alert pictures when a camera gives no live picture", async () => {
    noLive = true;
    const day3 = new Date("2027-01-06T05:00:00Z");
    await owner.towerVehicle.updateMany({ where: { companyId }, data: { lastSeenAt: day3 } });
    expect(await runCameraBot(day3, deps, companyId)).toBe(1);
    expect((await row("CAM-1")).vehicle.cameraChecks).toMatchObject([{ channel: 1, source: "ALERT" }]);
    expect(await row("CAM-3")).toMatchObject({ cameraNote: "Online, but the cameras gave no picture." });
  });
});

describe("live video", () => {
  const asked: string[] = [];
  const source = (name: string, url: string | null | Error) => async () => {
    asked.push(name);
    if (url instanceof Error) throw url;
    return url;
  };
  const frame = async (url: string) => {
    if (url.includes("broken")) throw new Error("bad video");
    return url.includes("empty") ? null : Buffer.from(url);
  };
  const run = async (ds: string | null | Error, hetu: string | null) => {
    asked.length = 0;
    return (await firstLiveFrame("P-1", 1, [source("DriveSense", ds), source("Hetu", hetu)], frame))?.toString() ?? null;
  };

  it("asks DriveSense first, and Hetu only when DriveSense gives no picture", async () => {
    expect(await run("https://ds/live", "https://hetu/live")).toBe("https://ds/live");
    expect(asked).toEqual(["DriveSense"]);
    // No answer, no video, and a video without a picture.
    for (const ds of [new Error("no answer"), null, "https://ds/empty", "https://ds/broken"]) {
      expect(await run(ds, "https://hetu/live")).toBe("https://hetu/live");
      expect(asked).toEqual(["DriveSense", "Hetu"]);
    }
    expect(await run(null, null)).toBeNull();
  });
});
