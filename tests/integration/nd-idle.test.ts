/**
 * ND devices installed long ago on vehicles that make no trips: the list, the trips check and what a person decides.
 * Runs in its own temporary company and removes what it creates.
 */
import { PrismaClient } from "@prisma/client";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { CurrentUser } from "@/lib/auth";
import { createDb, tenantContext, type AppDb } from "@/lib/db";
import { buildWorkbook } from "@/lib/excel";
import { ndFixedService, ndIdleService, vehicleKey } from "@/modules/nd";
import { ndSource } from "@/modules/nd/nd.data";

const owner = new PrismaClient({ datasourceUrl: process.env.DIRECT_DATABASE_URL });
const stamp = Date.now().toString(36);
let companyId: string;
let db: AppDb;
let user: CurrentUser;

const ago = (days: number) => new Date(Date.now() - days * 86_400_000 - 60_000);
const iso = (days: number) => ago(days).toISOString().slice(0, 10);
const trips = (list: [vehicle: string, device: string, days: number][]) =>
  vi.spyOn(ndSource, "tripsStarted").mockResolvedValue(list.map(([vehicleNo, deviceId, d]) => ({ vehicleNo, deviceId, site: "SKP", at: ago(d) })));
const file = async (rows: [string, string, string][]) =>
  new File(
    [new Uint8Array(await buildWorkbook({ name: "sheet1", headers: ["Vehicle Number", "Fleet/Transport Company", "Device No.", "Driver", "Installation Time"], rows: rows.map(([v, d, on]) => [v, "Test_Fleet", d, "PRIVATE", on]) }))],
    "vehicles.xlsx",
  );
const waiting = async () => (await ndIdleService.overview(db)).waiting.map((r) => `${r.vehicleNo} ${r.state}`).sort();
const idOf = async (v: string) => (await db.ndInstalled.findFirstOrThrow({ where: { key: vehicleKey(v) } })).id;
const LIST: [string, string, string][] = [
  ["A-1", "D1", iso(200)],
  ["B-2", "D2", iso(200)],
  ["C-3", "D3", iso(200)],
  ["D-4", "D4", iso(5)],
  ["E-5", "D5", iso(200)],
];

beforeAll(async () => {
  companyId = (await owner.company.create({ data: { name: `ND idle ${stamp}` } })).id;
  const u = await owner.user.create({ data: { companyId, fullName: "Idle", email: `idle-${stamp}@test.local`, role: "ADMIN", passwordHash: "x" } });
  db = createDb(tenantContext(companyId, u.id));
  user = { id: u.id, role: "ADMIN", companyId, fullName: u.fullName, email: u.email, customRoleId: null, permissions: [] } as unknown as CurrentUser;
});
afterEach(() => vi.restoreAllMocks());
afterAll(async () => {
  await owner.ndInstalled.deleteMany({ where: { companyId } });
  await owner.ndFixedDevice.deleteMany({ where: { companyId } });
  await owner.notification.deleteMany({ where: { companyId } });
  await owner.auditLog.deleteMany({ where: { companyId } });
  await owner.user.deleteMany({ where: { companyId } });
  await owner.company.delete({ where: { id: companyId } });
  await owner.$disconnect();
});

describe("installed long ago, no trips", () => {
  it("reads the DriveSense vehicle list, and says nothing before trips are read", async () => {
    expect(await ndIdleService.importFile(db, user, await file(LIST))).toMatchObject({ added: 5, updated: 0 });
    expect(await ndIdleService.overview(db)).toMatchObject({ total: 5, unread: 5, installedLong: 4, waiting: [] });
    vi.spyOn(ndSource, "tripsStarted").mockRejectedValue(new Error("down"));
    await expect(ndIdleService.check(db, companyId)).rejects.toThrow("down");
    expect((await ndIdleService.overview(db)).unread).toBe(5);
    expect(JSON.stringify(await db.ndInstalled.findMany())).not.toContain("PRIVATE");
  });

  it("finds the vehicles without trips, also by the device on another vehicle", async () => {
    vi.spyOn(ndSource, "deviceReadings").mockResolvedValue(new Map([["B2", { state: "seen", at: ago(3) }], ["C3", { state: "failed" }]]));
    trips([["A 1", "", 2], ["B-2", "", 15], ["Z-9", "D5", 1], ["C-3", "", 201]]);
    await ndIdleService.check(db, companyId);
    expect(await waiting()).toEqual(["B-2 CHECK", "C-3 LONG"]);
    const rows = await db.ndInstalled.findMany({ where: { key: { in: ["B2", "C3"] } }, orderBy: { key: "asc" } });
    expect(rows.map((r) => [!!r.lastSeenAt, !!r.seenCheckedAt])).toEqual([[true, true], [false, false]]);
  });

  it("sends a device to removal without putting it on the permanent list, and closes it when trips start again", async () => {
    await ndIdleService.decide(db, user, { ids: [await idOf("B-2"), await idOf("C-3")], decision: "REMOVE" });
    expect(await waiting()).toEqual([]);
    const { devices, tasks } = await ndFixedService.overview(db);
    expect(devices).toHaveLength(0);
    expect(tasks.map((t) => `${t.device.vehicleNo} ${t.kind}`).sort()).toEqual(["B-2 REMOVAL", "C-3 REMOVAL"]);
    // The offline check does not touch them.
    expect(await ndFixedService.check(db, companyId)).toMatchObject({ checked: 0 });

    await owner.ndDeviceTask.updateMany({ where: { companyId }, data: { openedAt: ago(2) } });
    trips([["B-2", "", 0]]);
    vi.spyOn(ndSource, "deviceReadings").mockResolvedValue(new Map());
    await ndIdleService.check(db, companyId);
    const open = (await ndFixedService.overview(db)).tasks;
    expect(open.map((t) => t.device.vehicleNo)).toEqual(["C-3"]);
    await ndFixedService.taskAction(db, user, { id: open[0].id, action: "removed", note: "" });
    // The same old file does not bring it back; a new installation does.
    await ndIdleService.importFile(db, user, await file(LIST));
    expect((await ndIdleService.overview(db)).total).toBe(4);
    await ndIdleService.importFile(db, user, await file([["C-3", "D33", iso(1)]]));
    expect((await ndIdleService.overview(db)).total).toBe(5);
  });

  it("moves a permanent device to the offline rule, and asks again when it is taken off", async () => {
    await owner.ndInstalled.updateMany({ where: { companyId, key: { in: ["A1", "E5"] } }, data: { lastTripAt: ago(40) } });
    expect(await waiting()).toEqual(["A-1 LONG", "E-5 LONG"]);
    await ndIdleService.decide(db, user, { ids: [await idOf("A-1")], decision: "PERMANENT" });
    await ndIdleService.decide(db, user, { ids: [await idOf("E-5")], decision: "LEAVE" });
    expect(await waiting()).toEqual([]);
    const { devices, tasks } = await ndFixedService.overview(db);
    expect([devices.map((d) => d.vehicleNo), tasks.length]).toEqual([["A-1"], 0]);
    await expect(ndIdleService.decide(db, user, { ids: [await idOf("A-1")], decision: "REMOVE" })).rejects.toThrow(/no longer/);
    await ndFixedService.takeOff(db, user, devices[0].id);
    expect(await waiting()).toEqual(["A-1 LONG"]);
  });
});