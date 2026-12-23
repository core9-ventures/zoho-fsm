/**
 * Non Dedicated (ND): vehicle test entries and the per-plant chat, with the dummy test bot.
 *  - Gate staff see and use only their own plant; the office sees every plant.
 *  - An entry needs the Bilty photo; saving it runs the test and posts the result in the plant's chat.
 *  - "check again" / "dobara" tests again; after 3 failed tries a test is escalated.
 *  - A gate chat message naming a vehicle starts its test.
 *  - Chat message options: Reply, read ticks and Info, Delete for everyone (own within the time limit, Admin any).
 * Runs against the seeded dev database (Demo company), with its own temporary users, and removes what it creates.
 */
import { rm } from "node:fs/promises";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { CurrentUser } from "@/lib/auth";
import { createDb, tenantContext, type AppDb } from "@/lib/db";
import { BadRequestError, ForbiddenError, NotFoundError } from "@/lib/errors";
import { ND_DEFAULT_CONFIG, ndEntryListQuerySchema, ndService } from "@/modules/nd";
import { asksRetest, vehicleInText } from "@/modules/nd/nd.bot";
import { dummySource as ndSource } from "@/modules/nd/nd.source";
import { TINY_PNG } from "../helpers/images";

const owner = new PrismaClient({ datasourceUrl: process.env.DIRECT_DATABASE_URL });
const stamp = Date.now().toString(36);

let companyId: string;
const users: Record<"kbf" | "skp" | "office" | "admin" | "both", { user: CurrentUser; db: AppDb }> = {} as never;

const asUser = (u: { id: string; role: string; companyId: string | null; fullName: string; email: string }) =>
  ({
    id: u.id,
    role: u.role,
    customRoleId: null,
    customRoleName: null,
    permissions: [],
    companyId: u.companyId,
    fullName: u.fullName,
    email: u.email,
    via: "session",
  }) as CurrentUser;

const bilty = () => new File([TINY_PNG], "bilty.png", { type: "image/png" });

beforeAll(async () => {
  const admin = await owner.user.findFirstOrThrow({ where: { email: "admin@demo.local" } });
  companyId = admin.companyId!;
  const make = async (key: "kbf" | "skp" | "office" | "admin" | "both", role: "GATE_STAFF" | "DISPATCHER" | "ADMIN", ndSite: string | string[] | null) => {
    const ndSites = ndSite === null ? [] : Array.isArray(ndSite) ? ndSite : [ndSite];
    const u = await owner.user.create({
      data: { companyId, fullName: `ND test ${key}`, email: `nd-${key}-${stamp}@test.local`, role, ndSites, passwordHash: "x" },
    });
    users[key] = { user: asUser(u), db: createDb(tenantContext(companyId, u.id)) };
  };
  await make("kbf", "GATE_STAFF", "KBF");
  await make("skp", "GATE_STAFF", "SKP");
  await make("office", "DISPATCHER", null);
  await make("admin", "ADMIN", null);
  await make("both", "GATE_STAFF", ["KBF", "SKP"]);
});

afterAll(async () => {
  const ids = Object.values(users).map((u) => u.user.id);
  const entries = await owner.ndEntry.findMany({ where: { createdById: { in: ids } }, select: { id: true } });
  const messages = await owner.ndMessage.findMany({ where: { createdById: { in: ids } }, select: { id: true } });
  const owners = [...entries, ...messages].map((x) => x.id);
  const files = await owner.attachment.findMany({ where: { entityId: { in: owners } }, select: { storageKey: true, thumbKey: true } });
  const keys = new Set(files.flatMap((f) => [f.storageKey, f.thumbKey]).filter(Boolean) as string[]);
  for (const k of keys) await rm(path.resolve(process.env.UPLOAD_DIR ?? "./uploads", k), { force: true });
  await owner.attachment.deleteMany({ where: { entityId: { in: owners } } });
  await owner.auditLog.deleteMany({ where: { OR: [{ entityId: { in: owners } }, { userId: { in: ids } }] } });
  await owner.ndMessageRead.deleteMany({ where: { OR: [{ userId: { in: ids } }, { messageId: { in: messages.map((m) => m.id) } }] } });
  await owner.ndMessage.deleteMany({ where: { id: { in: messages.map((m) => m.id) } } });
  await owner.ndEntry.deleteMany({ where: { id: { in: entries.map((e) => e.id) } } });
  await owner.user.deleteMany({ where: { id: { in: ids } } });
  await owner.$disconnect();
});

const create = (who: "kbf" | "skp" | "office", site: string, vehicleNo: string, withBilty = true) =>
  ndService.createEntry(users[who].db, users[who].user, { site, vehicleNo, note: "" }, withBilty ? { BILTY: bilty() } : {});

describe("ND entries", () => {
  it("gate staff only get their own plant", async () => {
    const { db, user } = users.kbf;
    expect((await ndService.sites(db, user)).map((s) => s.code)).toEqual(["KBF"]);
    await expect(create("kbf", "SKP", "GLTE-512")).rejects.toBeInstanceOf(ForbiddenError);
    expect((await ndService.sites(users.office.db, users.office.user)).length).toBeGreaterThan(1);
  });

  it("gate staff with two plants use both, and only those", async () => {
    const { db, user } = users.both;
    expect((await ndService.sites(db, user)).map((s) => s.code).sort()).toEqual(["KBF", "SKP"]);
    const kbf = await ndService.createEntry(db, user, { site: "KBF", vehicleNo: "TLC-145", note: "" }, { BILTY: bilty() });
    const skp = await ndService.createEntry(db, user, { site: "SKP", vehicleNo: "GLTE-512", note: "" }, { BILTY: bilty() });
    await expect(
      ndService.createEntry(db, user, { site: "ISB/PSW", vehicleNo: "GLTE-512", note: "" }, { BILTY: bilty() }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    const mine = await ndService.listEntries(db, user, ndEntryListQuerySchema.parse({ pageSize: 100 }));
    expect(mine.items.map((e) => e.id)).toEqual(expect.arrayContaining([kbf.id, skp.id]));
    expect(mine.items.every((e) => ["KBF", "SKP"].includes(e.site))).toBe(true);
    const onlySkp = await ndService.listEntries(db, user, ndEntryListQuerySchema.parse({ site: "SKP", pageSize: 100 }));
    expect(onlySkp.items.every((e) => e.site === "SKP")).toBe(true);
    const other = await ndService.listEntries(db, user, ndEntryListQuerySchema.parse({ site: "ISB/PSW" }));
    expect(other.items).toHaveLength(0);
    await expect(ndService.sendMessage(db, user, { site: "SKP", body: "hello" })).resolves.toBeTruthy();
    await expect(ndService.sendMessage(db, user, { site: "ISB/PSW", body: "hello" })).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("needs the Bilty photo; saving runs the test and posts it in the chat", async () => {
    await expect(create("kbf", "KBF", "TLC-145", false)).rejects.toBeInstanceOf(BadRequestError);
    const { id } = await create("kbf", "KBF", "TLC-145");
    const e = await ndService.getEntry(users.kbf.db, users.kbf.user, id);
    expect(e).toMatchObject({ testStatus: "OK", attempts: 1, transporter: "Bismillah Transport" });
    expect(e.checks).toHaveLength(5);
    expect(e.checks.every((c) => c.status === "OK")).toBe(true);
    expect(e.files.map((f) => f.slot)).toEqual(["BILTY"]);
    const chat = await ndService.messages(users.kbf.db, users.kbf.user, "KBF");
    const mine = chat.filter((m) => m.entryId === id);
    expect(mine.map((m) => m.authorKind)).toEqual(["GATE", "BOT"]);
    expect(mine[0].file?.kind).toBe("PHOTO");
    expect(mine[1].body).toContain("Testing OK");
  });

  it("a vehicle of another plant is refused", async () => {
    await expect(create("kbf", "KBF", "GLTE-512")).rejects.toBeInstanceOf(BadRequestError);
  });

  it("check again: Not OK, then OK once the site fixed it; an OK test is not run again", async () => {
    const { id } = await create("kbf", "KBF", "MNA-902");
    expect((await ndService.getEntry(users.kbf.db, users.kbf.user, id)).testStatus).toBe("NOT_OK");
    expect(await ndService.retest(users.kbf.db, users.kbf.user, id)).toMatchObject({ status: "OK" });
    await expect(ndService.retest(users.kbf.db, users.kbf.user, id)).rejects.toBeInstanceOf(BadRequestError);
  });

  it("is escalated after 3 failed tries", async () => {
    const { id } = await create("skp", "SKP", "JW-3541");
    await ndService.retest(users.skp.db, users.skp.user, id);
    expect(await ndService.retest(users.skp.db, users.skp.user, id)).toMatchObject({ status: "ESCALATED" });
    const e = await ndService.getEntry(users.skp.db, users.skp.user, id);
    expect(e.attempts).toBe(3);
    expect(e.checks.find((c) => c.key === "ANGLE")?.status).toBe("FAIL");
  });

  it("checks again by itself when only alerts are missing, posting each check, without counting tries; a test by hand replaces it", async () => {
    const { db, user } = users.kbf;
    // KHI-4410: the ADAS alert is missing, which waiting can fix.
    const { id } = await create("kbf", "KBF", "KHI-4410");
    const botOf = async () =>
      (await ndService.messages(db, user, "KBF")).filter((m) => m.entryId === id && m.authorKind === "BOT").map((m) => m.body);
    expect((await botOf()).at(-1)).toContain("I will check again by myself every 60 seconds, up to 3 times");
    // Each automatic check posts its result and when the next one runs; the try count stays 1.
    expect(await ndService.autoCheck(db, companyId, id, 1, 1)).toBe("waiting");
    expect((await botOf()).at(-1)).toContain("Automatic check 1 of 3. Checking again in 60 seconds.");
    expect(await ndService.autoCheck(db, companyId, id, 1, 2)).toBe("waiting");
    expect(await botOf()).toHaveLength(3);
    // The last one says so.
    expect(await ndService.autoCheck(db, companyId, id, 1, 3)).toBe("NOT_OK");
    expect((await botOf()).at(-1)).toContain("Automatic check 3 of 3, still not OK. That was the last automatic check.");
    expect((await ndService.getEntry(db, user, id)).attempts).toBe(1);
    // After a test by hand, a waiting automatic check of the old try does nothing.
    await ndService.retest(db, user, id);
    expect(await ndService.autoCheck(db, companyId, id, 1, 1)).toBe("skipped");
  });

  it("with a message for every re-check turned off, only the last automatic check is posted", async () => {
    const { db, user } = users.kbf;
    const admin = users.admin;
    await ndService.saveTestConfig(admin.db, admin.user, { ...(await ndService.testConfig(admin.db)), autoRetryMessages: false });
    try {
      const { id } = await create("kbf", "KBF", "KHI-4410");
      const botOf = async () =>
        (await ndService.messages(db, user, "KBF")).filter((m) => m.entryId === id && m.authorKind === "BOT").map((m) => m.body);
      expect(await ndService.autoCheck(db, companyId, id, 1, 1)).toBe("waiting");
      expect(await ndService.autoCheck(db, companyId, id, 1, 2)).toBe("waiting");
      expect(await botOf()).toHaveLength(1);
      expect(await ndService.autoCheck(db, companyId, id, 1, 3)).toBe("NOT_OK");
      expect(await botOf()).toHaveLength(2);
      expect((await botOf()).at(-1)).toContain("Checked again by myself 3 times, still not OK");
    } finally {
      await ndService.resetTestConfig(admin.db, admin.user);
    }
  });

  it("does not check again by itself when someone has to act (camera angle)", async () => {
    const { id } = await create("skp", "SKP", "JW-3541");
    const chat = await ndService.messages(users.skp.db, users.skp.user, "SKP");
    expect(chat.filter((m) => m.entryId === id && m.authorKind === "BOT").at(-1)?.body).not.toContain("by myself");
  });

  it("an unknown vehicle fails the account check", async () => {
    const { id } = await create("skp", "SKP", `ZZ-${stamp}`);
    const e = await ndService.getEntry(users.skp.db, users.skp.user, id);
    expect(e.testStatus).toBe("NOT_OK");
    expect(e.checks.find((c) => c.key === "ACCOUNT")?.status).toBe("FAIL");
  });

  it("gate staff cannot open another plant's entry or file; the office can", async () => {
    const { id } = await create("kbf", "KBF", "TLC-145");
    await expect(ndService.getEntry(users.skp.db, users.skp.user, id)).rejects.toBeInstanceOf(NotFoundError);
    const office = await ndService.getEntry(users.office.db, users.office.user, id);
    const meta = { entityType: "ND_ENTRY", entityId: id };
    expect(office.id).toBe(id);
    expect(await ndService.canOpenFile(users.skp.db, users.skp.user, meta)).toBe(false);
    expect(await ndService.canOpenFile(users.kbf.db, users.kbf.user, meta)).toBe(true);
    expect(await ndService.canOpenFile(users.office.db, users.office.user, meta)).toBe(true);
    const list = await ndService.listEntries(users.skp.db, users.skp.user, ndEntryListQuerySchema.parse({ site: "KBF" }));
    expect(list.items.every((x) => x.site === "SKP")).toBe(true);
  });
});

describe("ND chat bot", () => {
  it("a gate message naming a vehicle starts its test, and dobara / check again test it again", async () => {
    const { db, user } = users.kbf;
    await ndService.sendMessage(db, user, { site: "KBF", body: "KHI-4410 alerts" }, bilty());
    let entry = (await ndService.listEntries(db, user, ndEntryListQuerySchema.parse({ search: "KHI-4410" }))).items.find(
      (e) => e.note === "Asked in the ND chat",
    )!;
    expect(entry).toMatchObject({ testStatus: "NOT_OK", attempts: 1 });
    expect(entry.files.map((f) => f.slot)).toEqual(["BILTY"]);
    await ndService.sendMessage(db, user, { site: "KBF", body: "dobara" });
    await ndService.sendMessage(db, user, { site: "KBF", body: "khi 4410 check again" });
    entry = await ndService.getEntry(db, user, entry.id);
    expect(entry).toMatchObject({ testStatus: "OK", attempts: 3 });
  });

  it("the office's messages do not start tests; plain text gets no bot answer", async () => {
    const before = await ndService.messages(users.office.db, users.office.user, "KBF");
    await ndService.sendMessage(users.office.db, users.office.user, { site: "KBF", body: "TLC-145 please wait" });
    await ndService.sendMessage(users.kbf.db, users.kbf.user, { site: "KBF", body: "Assalam o alaikum" });
    const after = await ndService.messages(users.office.db, users.office.user, "KBF", before.at(-1)?.createdAt);
    expect(after.map((m) => m.authorKind)).toEqual(["TEAM", "GATE"]);
    await expect(ndService.sendMessage(users.kbf.db, users.kbf.user, { site: "KBF", body: " " })).rejects.toBeInstanceOf(BadRequestError);
  });

  it("reads vehicle numbers and retest words in English, Roman Urdu and Urdu", async () => {
    const vehicles = await ndSource.vehicles();
    expect(vehicleInText("cor 2601 jw-3541 check alerts", vehicles)?.vehicleNo).toBe("COR-2601");
    expect(vehicleInText("GLTE-512 alerts", vehicles)?.vehicleNo).toBe("GLTE-512");
    expect(vehicleInText("hello", vehicles)).toBeUndefined();
    expect(asksRetest("Dobara")).toBe(true);
    expect(asksRetest("check again please")).toBe(true);
    expect(asksRetest("دوبارہ")).toBe(true);
    expect(asksRetest("alerts")).toBe(false);
  });
});

describe("ND test settings", () => {
  it("are saved for the company, used by the next test, and reset to the defaults", async () => {
    const { db, user } = users.office;
    const before = await owner.ndTestConfig.findUnique({ where: { companyId } });
    try {
      const custom = structuredClone(ND_DEFAULT_CONFIG);
      custom.maxTries = 5;
      custom.checks.find((c) => c.key === "ANGLE")!.enabled = false;
      await ndService.saveTestConfig(db, user, custom);
      const read = await ndService.testConfig(db);
      expect(read.maxTries).toBe(5);
      expect(read.checks.filter((c) => c.enabled)).toHaveLength(4);

      const { id } = await create("office", "SKP", "LES-7788");
      const entry = await ndService.getEntry(db, user, id);
      expect(entry.testStatus).toBe("OK");
      expect(entry.checks.map((c) => c.key)).not.toContain("ANGLE");
      expect(entry.checks).toHaveLength(4);

      expect(await ndService.resetTestConfig(db, user)).toEqual(ND_DEFAULT_CONFIG);
    } finally {
      // Leave the company's settings as they were.
      if (before) await owner.ndTestConfig.update({ where: { companyId }, data: { maxTries: before.maxTries, windowMinutes: before.windowMinutes, checks: before.checks ?? [] } });
      else await owner.ndTestConfig.deleteMany({ where: { companyId } });
    }
  });
});

describe("ND zero alerts", () => {
  it("lists trips on the road with no alert since they started, offline ones apart, with the test before the trip", async () => {
    const { db, user } = users.office;
    const w = await ndService.silentWatch(db, user, undefined, 2);
    expect(w.error).toBeNull();
    expect(w.hours).toBe(2);
    // JW-3541 and MNA-902 have alerts on their trip; the rest have none. PSH-1207 is offline.
    const all = [...w.silent, ...w.offline].map((t) => t.vehicleNo).sort();
    expect(all).toEqual(["GLTE-512", "KHI-4410", "PSH-1207", "TLC-145"]);
    expect(w.offline.map((t) => t.vehicleNo)).toEqual(["PSH-1207"]);
    expect(w.silent.every((t) => t.online === true && t.hoursRunning >= 2)).toBe(true);
    // Longest on the road first.
    expect(w.silent.map((t) => t.hoursRunning)).toEqual([...w.silent.map((t) => t.hoursRunning)].sort((x, y) => y - x));

    // A passed test before the trip shows on the row.
    const glte = w.silent.find((t) => t.vehicleNo === "GLTE-512")!;
    const started = new Date(`${glte.startedAt!.replace(" ", "T")}+05:00`).getTime();
    const entry = await owner.ndEntry.create({
      data: { companyId, site: glte.site, vehicleNo: "GLTE-512", testStatus: "OK", createdAt: new Date(started - 3_600_000), createdById: user.id },
    });
    const again = await ndService.silentWatch(db, user, undefined, 2);
    expect(again.silent.find((t) => t.vehicleNo === "GLTE-512")!.test).toMatchObject({ entryId: entry.id, status: "OK" });

    // Nothing has been on the road for 12 hours; an unknown choice falls back to 4.
    expect((await ndService.silentWatch(db, user, undefined, 12)).checked).toBe(0);
    expect((await ndService.silentWatch(db, user, undefined, 5)).hours).toBe(4);
    // Gate staff only see their own plant.
    const gate = await ndService.silentWatch(users.skp.db, users.skp.user, "KBF", 2);
    expect([...gate.silent, ...gate.offline].every((t) => t.site === "SKP")).toBe(true);
  });
});

describe("ND tamper watch", () => {
  it("lists the trips in progress with their probe occlusion and driver anomaly alerts, newest first, by plant", async () => {
    const { db, user } = users.office;
    const all = await ndService.tamperWatch(db, user);
    expect(all.error).toBeNull();
    expect(all.trips.map((t) => t.vehicleNo)).toEqual(["JW-3541", "MNA-902", "GLTE-512", "KHI-4410", "PSH-1207", "TLC-145"]);
    const jw = all.trips[0];
    expect(jw.alerts.map((a) => a.name)).toEqual(["Probe occlusion", "Probe occlusion", "Driver anomaly"]);
    expect(jw.alerts.filter((a) => a.markedTampered)).toHaveLength(1);
    expect(jw.alerts[0].at > jw.alerts[1].at).toBe(true);
    expect(all.trips.find((t) => t.vehicleNo === "GLTE-512")!.alerts).toEqual([]);

    // One plant only.
    const kbf = await ndService.tamperWatch(db, user, "KBF");
    expect(kbf.trips.map((t) => t.vehicleNo)).toEqual(["MNA-902", "KHI-4410", "TLC-145"]);
    // Gate staff only ever see their own plant.
    const gate = await ndService.tamperWatch(users.skp.db, users.skp.user, "KBF");
    expect(gate.trips.every((t) => t.site === "SKP")).toBe(true);
  });
});
