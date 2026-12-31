/** The driver shift bot with made-up positions, pictures and face model, in its own temporary company. */
import { PrismaClient } from "@prisma/client";
import { readFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { CurrentUser } from "@/lib/auth";
import { createDb, tenantContext, type AppDb } from "@/lib/db";
import { env } from "@/lib/env";
import { deleteStoredFile } from "@/lib/storage";
import { runShiftBot, shiftService, type FaceAnswer, type ShiftDeps } from "@/modules/tower";

const owner = new PrismaClient({ datasourceUrl: process.env.DIRECT_DATABASE_URL });
let companyId: string;
let customerId: string;
let db: AppDb;
let user: CurrentUser;
let deps: ShiftDeps;
let points: { at: Date; speed: number }[] = [];
let answer: FaceAnswer = { face: true, people: 1, change: "SAME" };
const compared: boolean[] = [];
let asked: Map<string, Date>;
let lived = 0;
let down = false;

// The bot picks its pictures by the real clock, so the drives are of today.
const now = new Date(Math.floor(Date.now() / 60_000) * 60_000);
const ago = (min: number) => new Date(now.getTime() - min * 60_000);
const pk = (d: Date) => new Date(d.getTime() + 5 * 3_600_000).toISOString().slice(0, 19).replace("T", " ");
const run = (from: number, to: number, speed = 60) => Array.from({ length: from - to + 1 }, (_, i) => ({ at: ago(from - i), speed }));
const rows = () => owner.driveStretch.findMany({ where: { companyId }, orderBy: { startAt: "asc" } });
const view = async () => (await shiftService.list(db, user, { customerId }, ago(24 * 60), now))[0];

beforeAll(async () => {
  companyId = (await owner.company.create({ data: { name: `Shift ${Date.now()}` } })).id;
  const u = await owner.user.create({ data: { companyId, fullName: "Tester", email: `s-${Date.now()}@test.local`, role: "ADMIN", passwordHash: "x" } });
  user = { id: u.id, role: "ADMIN", companyId, fullName: "Tester", customRoleId: null, permissions: [] } as unknown as CurrentUser;
  db = createDb(tenantContext(companyId, u.id));
  customerId = (await owner.customer.create({ data: { companyId, name: "A", legacyId: "ul" } })).id;
  for (const [plate, fleet] of [["SHF-1", "P BSL LH"], ["SHF-2", "S BSL KHI"]]) {
    const v = await owner.vehicle.create({ data: { companyId, customerId, code: plate, plate, fleet, inRegister: true } });
    await owner.towerVehicle.create({ data: { companyId, vehicleId: v.id } });
  }
  const picture = await sharp({ create: { width: 64, height: 48, channels: 3, background: "#456" } }).jpeg().toBuffer();
  deps = {
    speeds: async (asks) => {
      asked = new Map(asks.map((a) => [a.key, a.since]));
      return { points: new Map(asks.map((a) => [a.key, points.filter((p) => p.at >= a.since)])) };
    },
    shots: async () =>
      new Map([["SHF1", [550, 250].flatMap((m) => [{ channel: 65, at: pk(ago(m)), path: "a.jpg", video: false }, { channel: 64, at: pk(ago(m)), path: "road.jpg", video: false }])]]),
    load: async (s) => (s.path === "a.jpg" ? picture : null),
    live: async () => (lived++, picture),
    look: async (_now, before) => {
      if (down) throw new Error("away");
      compared.push(!!before);
      return answer;
    },
  };
});
afterAll(async () => {
  for (const d of await rows()) if (d.picture) await deleteStoredFile(d.picture);
  await owner.vehicle.deleteMany({ where: { companyId } });
  await owner.customer.deleteMany({ where: { companyId } });
  await owner.auditLog.deleteMany({ where: { companyId } });
  await owner.user.deleteMany({ where: { companyId } });
  await owner.company.delete({ where: { id: companyId } });
  await owner.$disconnect();
});

describe("driver shift bot", () => {
  it("keeps the driving time of Primary vehicles only, also while the faces cannot be compared", async () => {
    // 200 minutes of driving, a stop of 100 minutes, and 200 minutes more.
    points = [...run(600, 400), ...run(399, 301, 0), ...run(300, 100)];
    down = true;
    expect(await runShiftBot(now, deps, companyId)).toBe(0);
    expect([...asked.keys()]).toEqual(["SHF1"]);
    expect(await rows()).toMatchObject([{ minutes: 200, checkedAt: null }, { minutes: 200, checkedAt: null }]);
    expect((await view()).shift).toMatchObject({ state: "CHECK", sure: 200, most: 400, seen: "UNKNOWN" });
    down = false;
  });

  it("waits while the picture server gives nothing", async () => {
    expect(await runShiftBot(now, { ...deps, load: async () => null }, companyId)).toBe(0);
    expect(await rows()).toMatchObject([{ checkedAt: null }, { checkedAt: null }]);
  });
  it("compares the driver before and after the stop, from the driver camera", async () => {
    expect(await runShiftBot(now, deps, companyId)).toBe(2);
    expect(compared).toEqual([false, true]);
    expect(await rows()).toMatchObject([{ change: null, source: "ALERT" }, { change: "SAME", people: 1 }]);
    expect((await view()).shift).toMatchObject({ state: "OVER", sure: 400, seen: "ONE" });
    // Encrypted on the disk, a picture again for a person with the right to see it.
    const [{ id, picture }] = await rows();
    const isJpeg = (b: Buffer) => b[0] === 0xff && b[1] === 0xd8;
    expect(isJpeg(await readFile(path.join(env.UPLOAD_DIR, picture!)))).toBe(false);
    expect(isJpeg(await shiftService.picture(db, id))).toBe(true);
    expect(await runShiftBot(now, deps, companyId)).toBe(0);
    expect(compared).toHaveLength(2);
    expect(await rows()).toHaveLength(2);
  });

  it("lets a person correct it, and never changes that again", async () => {
    const [, second] = await rows();
    await shiftService.review(db, user, { id: second.id, change: "CHANGED" });
    await runShiftBot(now, deps, companyId);
    expect((await rows())[1]).toMatchObject({ change: "CHANGED", reviewedByName: "Tester" });
    expect((await view()).shift).toMatchObject({ state: "OK", sure: 200, seen: "TWO" });
    expect(await owner.auditLog.count({ where: { companyId, entityType: "DriveStretch" } })).toBe(1);
  });

  it("follows a drive that goes on, with one live picture an hour at most", async () => {
    points = [...points, ...run(99, 61, 0), ...run(60, 30)];
    answer = { face: false, people: 0, change: "UNSURE" };
    await runShiftBot(ago(30), deps, companyId);
    await runShiftBot(ago(25), deps, companyId);
    expect(lived).toBe(1);
    points = [...points, ...run(29, 0)];
    answer = { face: true, people: 2, change: "CHANGED" };
    await owner.driveStretch.updateMany({ where: { companyId }, data: { triedAt: null } });
    await runShiftBot(now, deps, companyId);
    expect(await rows()).toHaveLength(3);
    expect((await rows())[2]).toMatchObject({ minutes: 60, source: "LIVE", people: 2, change: "CHANGED" });
    expect((await view()).shift).toMatchObject({ driving: true });
  });

  it("changes nothing while the database is away", async () => {
    const before = await rows();
    await runShiftBot(now, { ...deps, speeds: async () => ({ points: new Map() }) }, companyId);
    expect(await rows()).toEqual(before);
  });

  it("drops a picture that is from after a stop that shows up late", async () => {
    const [first] = await rows();
    const cut = ago(560);
    await owner.driveStretch.update({ where: { id: first.id }, data: { picture: null, change: null } });
    await owner.driveStretch.update({ where: { id: first.id }, data: { picture: "gone.jpg", pictureAt: ago(550), checkedAt: now } });
    await owner.towerVehicle.updateMany({ where: { companyId }, data: { shiftReadTo: ago(500) } });
    const all = points;
    points = points.filter((p) => p.at <= cut || p.at >= ago(540));
    down = true;
    await runShiftBot(now, deps, companyId);
    down = false;
    expect((await rows())[0]).toMatchObject({ endAt: cut, picture: null, pictureAt: null, change: "UNSURE" });
    points = all;
    if (first.picture) await deleteStoredFile(first.picture);
  });

  it("takes no picture for a plate that two clients have", async () => {
    const other = await owner.customer.create({ data: { companyId, name: "B" } });
    await owner.vehicle.create({ data: { companyId, customerId: other.id, code: "SHF-1B", plate: "SHF 1", inRegister: true } });
    await owner.driveStretch.deleteMany({ where: { companyId } });
    await owner.towerVehicle.updateMany({ where: { companyId }, data: { shiftReadTo: null } });
    points = [...run(600, 400), ...run(60, 0)];
    const before = [compared.length, lived];
    await runShiftBot(now, deps, companyId);
    expect([compared.length, lived]).toEqual(before);
    const list = await rows();
    expect(list.map((d) => d.picture)).toEqual([null, null]);
    expect(list[0].note).toContain("more than one client");
    await owner.vehicle.deleteMany({ where: { companyId, customerId: other.id } });
  });

  it("deletes old pictures, and later the rows", async () => {
    const later = (days: number) => new Date(now.getTime() + days * 86_400_000);
    points = [];
    const none = { ...deps, speeds: async () => ({ points: new Map() }) };
    await runShiftBot(later(15), none, companyId);
    expect((await rows()).every((d) => !d.picture)).toBe(true);
    await runShiftBot(later(91), none, companyId);
    expect(await rows()).toEqual([]);
  });

  it("is closed to another company", async () => {
    const other = createDb(tenantContext("someone-else", null));
    expect(await other.driveStretch.count()).toBe(0);
  });
});
