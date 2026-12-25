/**
 * Permanent ND devices: the bot opens redo and removal tasks, tells people once, closes a task when the vehicle is back,
 * and never treats "no answer" as offline. Runs in its own temporary company and removes what it creates.
 */
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { CurrentUser } from "@/lib/auth";
import { createDb, tenantContext, type AppDb } from "@/lib/db";
import { buildWorkbook } from "@/lib/excel";
import { ndFixedService, ndService, vehicleKey, type NdDeviceReading } from "@/modules/nd";
import { ndSource } from "@/modules/nd/nd.data";

const owner = new PrismaClient({ datasourceUrl: process.env.DIRECT_DATABASE_URL });
const stamp = Date.now().toString(36);
let companyId: string;
let db: AppDb;
let user: CurrentUser;
let other: string;

const ago = (days: number) => new Date(Date.now() - days * 86_400_000 - 60_000);
const answers = (map: Record<string, NdDeviceReading>, alerts: Record<string, string> = {}) => {
  vi.spyOn(ndSource, "deviceReadings").mockResolvedValue(new Map(Object.entries(map).map(([k, v]) => [vehicleKey(k), v])));
  vi.spyOn(ndSource, "latestAlerts").mockResolvedValue(new Map(Object.entries(alerts).map(([k, v]) => [vehicleKey(k), v])));
};
const open = () => db.ndDeviceTask.findMany({ where: { closedAt: null }, include: { device: true } });
const clear = async () => {
  await owner.ndFixedDevice.deleteMany({ where: { companyId } });
  await owner.notification.deleteMany({ where: { companyId } });
};

beforeAll(async () => {
  companyId = (await owner.company.create({ data: { name: `ND fixed ${stamp}` } })).id;
  const make = (key: string) =>
    owner.user.create({ data: { companyId, fullName: key, email: `${key}-${stamp}@test.local`, role: "ADMIN", passwordHash: "x" } });
  const u = await make("redo");
  other = (await make("removal")).id;
  db = createDb(tenantContext(companyId, u.id));
  user = { id: u.id, role: "ADMIN", companyId, fullName: u.fullName, email: u.email, customRoleId: null, permissions: [] } as unknown as CurrentUser;
  await ndFixedService.saveRules(db, user, { redoDays: 10, removalDays: 30, redoUserIds: [u.id], removalUserIds: [other] });
});
beforeEach(clear);
afterAll(async () => {
  vi.restoreAllMocks();
  await clear();
  await owner.ndFixedRule.deleteMany({ where: { companyId } });
  await owner.auditLog.deleteMany({ where: { companyId } });
  await owner.user.deleteMany({ where: { companyId } });
  await owner.company.delete({ where: { id: companyId } });
  await owner.$disconnect();
});

describe("permanent ND devices", () => {
  it("opens the right tasks, tells the right team once, and leaves unanswered vehicles alone", async () => {
    await ndFixedService.addLines(db, user, "A-1\nB-2\nC-3\nD-4\nE-5");
    answers({
      "A-1": { state: "seen", at: ago(1) },
      "B-2": { state: "seen", at: ago(12) },
      "C-3": { state: "seen", at: ago(31) },
      "D-4": { state: "failed" },
      "E-5": { state: "not-found" },
    });
    expect(await ndFixedService.check(db, companyId)).toMatchObject({ checked: 3, noAnswer: 1, notFound: 1, redo: 1, removal: 1 });
    expect((await open()).map((t) => `${t.device.vehicleNo} ${t.kind}`).sort()).toEqual(["B-2 REDO", "C-3 REMOVAL"]);

    // Again, and twice at once: nothing new, nobody told twice.
    await Promise.all([ndFixedService.check(db, companyId), ndFixedService.check(db, companyId)]);
    expect(await open()).toHaveLength(2);
    const notes = await owner.notification.findMany({ where: { companyId } });
    expect(notes.map((n) => [n.userId, n.link]).sort()).toEqual(
      [
        [user.id, "/nd/redo?tab=redo"],
        [other, "/nd/redo?tab=removal"],
      ].sort(),
    );
  });

  it("does not send a vehicle whose alerts show it is online", async () => {
    await ndFixedService.addLines(db, user, "A-1");
    const pk = new Date(Date.now() + 4 * 3_600_000).toISOString().slice(0, 19).replace("T", " "); // an hour ago in Pakistan
    answers({ "A-1": { state: "seen", at: ago(40) } }, { "A-1": pk });
    await ndFixedService.check(db, companyId);
    expect(await open()).toHaveLength(0);
  });

  it("keeps a fixed redo open until it is online, and moves a redo to removal", async () => {
    await ndFixedService.addLines(db, user, "A-1\nB-2");
    answers({ "A-1": { state: "seen", at: ago(12) }, "B-2": { state: "seen", at: ago(12) } });
    await ndFixedService.check(db, companyId);
    const a = (await open()).find((t) => t.device.vehicleNo === "A-1")!;
    await ndFixedService.taskAction(db, user, { id: a.id, action: "fixed", note: "New SIM" });
    await ndFixedService.check(db, companyId);
    expect((await open()).find((t) => t.id === a.id)?.status).toBe("FIXED");

    answers({ "A-1": { state: "seen", at: ago(0) }, "B-2": { state: "seen", at: ago(31) } });
    await ndFixedService.check(db, companyId);
    const now = await open();
    expect(now.map((t) => `${t.device.vehicleNo} ${t.kind}`)).toEqual(["B-2 REMOVAL"]);
    expect(await db.ndDeviceTask.findFirst({ where: { id: a.id } })).toMatchObject({ closeReason: "BACK_ONLINE", note: "New SIM" });

    // Removed: off the list, and it can be listed again later.
    await expect(ndFixedService.taskAction(db, user, { id: now[0].id, action: "fixed", note: "" })).rejects.toThrow();
    await ndFixedService.taskAction(db, user, { id: now[0].id, action: "removed", note: "" });
    expect((await ndFixedService.overview(db)).devices.map((d) => d.vehicleNo)).toEqual(["A-1"]);
    expect(await ndFixedService.addLines(db, user, "B 2")).toMatchObject({ added: 0, updated: 1 });
    expect((await ndFixedService.overview(db)).devices.find((d) => d.vehicleNo === "B-2")?.stage).toBe("WAITING");
  });

  it("finds the vehicle of a device listed by its number only", async () => {
    await ndFixedService.addLines(db, user, ",MDVR-10422\n,NO-SUCH");
    vi.restoreAllMocks(); // the dummy source: MDVR-10422 is COR-2601, offline 14 days
    await ndFixedService.check(db, companyId);
    expect((await open()).map((t) => `${t.device.vehicleNo} ${t.kind}`)).toEqual(["COR-2601 REDO"]);
    expect((await ndFixedService.overview(db)).devices.find((d) => d.deviceId === "NO-SUCH")?.stage).toBe("NOT_FOUND");
  });

  it("adds only the rows marked Yes from the list to mark, and refuses it while nothing is marked", async () => {
    const file = async (marks: string[]) =>
      new File(
        [
          new Uint8Array(
            await buildWorkbook({
              name: "Devices",
              headers: ["Permanent? (Yes/No)", "Vehicle", "Fleet / transporter", "Device number", "Installed on", "Days since installation"],
              rows: marks.map((m, i) => [m, `X-${i}`, "Fleet", `D-${i}`, "2026-05-01", 200]),
            }),
          ),
        ],
        "list.xlsx",
      );
    await expect(ndFixedService.importFile(db, user, await file(["", ""]))).rejects.toThrow(/Yes/);
    expect(await ndFixedService.importFile(db, user, await file(["Yes", "No", ""]))).toMatchObject({ added: 1, updated: 0 });
    expect((await ndFixedService.overview(db)).devices).toMatchObject([{ vehicleNo: "X-0", deviceId: "D-0", transporter: "Fleet" }]);
  });});

describe("tracked sites", () => {
  it("limits the office and gate staff to the tracked plants, and an empty list means every plant", async () => {
    vi.restoreAllMocks();
    const codes = async (u: CurrentUser) => (await ndService.sites(db, u)).map((s) => s.code);
    const g = await owner.user.create({
      data: { companyId, fullName: "gate", email: `gate-${stamp}@test.local`, role: "GATE_STAFF", ndSites: ["SKP", "KBF"], passwordHash: "x" },
    });
    const gate = { ...user, id: g.id, role: "GATE_STAFF" } as CurrentUser;
    const every = await codes(user);
    expect(every.length).toBeGreaterThan(1);

    await ndService.saveTrackedSites(db, user, ["KBF"]);
    expect(await codes(user)).toEqual(["KBF"]);
    expect(await codes(gate)).toEqual(["KBF"]);
    const watch = await ndService.tamperWatch(db, user);
    expect(watch.trips.length).toBeGreaterThan(0);
    expect(watch.trips.every((t) => t.site === "KBF")).toBe(true);
    // Asking for an untracked plant by its address does not show it either.
    expect((await ndService.tamperWatch(db, user, "SKP")).trips.every((t) => t.site === "KBF")).toBe(true);
    await expect(ndService.messages(db, user, "SKP")).rejects.toThrow(/not tracked/);

    await ndService.saveTrackedSites(db, user, ["ISB/PSW"]);
    await expect(codes(gate)).rejects.toThrow(/not tracked/);
    await expect(ndService.saveTrackedSites(db, user, ["NOPE"])).rejects.toThrow(/NOPE/);
    // Saving the redo limits keeps the tracked plants.
    await ndFixedService.saveRules(db, user, { redoDays: 10, removalDays: 30, redoUserIds: [], removalUserIds: [] });
    expect(await codes(user)).toEqual(["ISB/PSW"]);

    await ndService.saveTrackedSites(db, user, []);
    expect(await codes(user)).toEqual(every);
  });
});