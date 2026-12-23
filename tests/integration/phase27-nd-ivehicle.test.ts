/**
 * ND chat: a screenshot of the iVehicle main screen starts the vehicle's test (dummy data, no DriveSense).
 *  - The four ticks (GPS location, Network status, Recording, Platform Connection) must be green: that is "Vehicle
 *    online". Then only the DSM check runs.
 *  - The vehicle is found by its licence plate, else by its code (COR- and the last 4 digits of the device number).
 *  - Ticks not green: Not OK, and only a new screenshot tests it again ("dobara" asks for one).
 *  - Not on a Created trip: the bot says what is wrong and no entry is made. Any other photo keeps the old behaviour.
 * The photo reader (Tesseract) is replaced here by fixed reads; tests/unit/nd-ivehicle.test.ts covers the reader.
 */
import { rm } from "node:fs/promises";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { CurrentUser } from "@/lib/auth";
import { createDb, tenantContext, type AppDb } from "@/lib/db";
import { ND_IVEHICLE_NOTE, ndService } from "@/modules/nd";
import type { IVehicleRead } from "@/modules/nd/nd.ivehicle";
import { TINY_PNG } from "../helpers/images";

const screen = vi.hoisted(() => ({ next: { isIVehicle: false } as IVehicleRead, whileReading: undefined as undefined | (() => void) }));
vi.mock("@/modules/nd/nd.ivehicle", async (load) => ({
  ...(await load<typeof import("@/modules/nd/nd.ivehicle")>()),
  readIVehicleScreen: async () => {
    screen.whileReading?.();
    return screen.next;
  },
}));

const owner = new PrismaClient({ datasourceUrl: process.env.DIRECT_DATABASE_URL });
const stamp = Date.now().toString(36);
let companyId: string;
const users: Record<"kbf" | "skp" | "admin", { user: CurrentUser; db: AppDb }> = {} as never;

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

const photo = () => new File([TINY_PNG], "screen.png", { type: "image/png" });
const ticks = (notGreen: string[] = []) =>
  (["GPS", "NETWORK", "RECORDING", "PLATFORM"] as const).map((key) => ({ key, label: key, ok: !notGreen.includes(key) }));
const iVehicle = (plate: string | null, deviceId: string | null, notGreen: string[] = []): IVehicleRead => ({
  isIVehicle: true,
  ticks: ticks(notGreen),
  plate,
  deviceId,
  corCode: deviceId ? `COR-${deviceId.slice(-4)}` : null,
});

const lastBot = async (site: string) => {
  const m = await owner.ndMessage.findFirst({ where: { companyId, site, authorKind: "BOT" }, orderBy: { createdAt: "desc" } });
  return m?.body ?? "";
};
const screenEntry = (vehicleNo: string) =>
  owner.ndEntry.findFirst({
    where: { companyId, vehicleNo, note: ND_IVEHICLE_NOTE, createdById: { in: Object.values(users).map((u) => u.user.id) } },
    orderBy: { createdAt: "desc" },
  });

beforeAll(async () => {
  const admin = await owner.user.findFirstOrThrow({ where: { email: "admin@demo.local" } });
  companyId = admin.companyId!;
  const make = async (key: "kbf" | "skp" | "admin", role: "GATE_STAFF" | "ADMIN", ndSite: string | null) => {
    const u = await owner.user.create({
      data: { companyId, fullName: `ND screen ${key}`, email: `nd-screen-${key}-${stamp}@test.local`, role, ndSites: ndSite ? [ndSite] : [], passwordHash: "x" },
    });
    users[key] = { user: asUser(u), db: createDb(tenantContext(companyId, u.id)) };
  };
  await make("kbf", "GATE_STAFF", "KBF");
  await make("skp", "GATE_STAFF", "SKP");
  await make("admin", "ADMIN", null);
});

beforeEach(() => {
  screen.next = { isIVehicle: false };
  screen.whileReading = undefined;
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

describe("ND chat: iVehicle screenshot", () => {
  it("all four ticks green and the plate found: Vehicle online passes, then only DSM runs", async () => {
    screen.next = iVehicle("TLC-145", "9671526070145");
    const { db, user } = users.kbf;
    const { id } = await ndService.sendMessage(db, user, { site: "KBF", body: "" }, photo());
    const entry = (await screenEntry("TLC-145"))!;
    expect(entry).toMatchObject({ site: "KBF", testStatus: "OK", attempts: 1, transporter: "Bismillah Transport" });
    expect((entry.checks as { key: string; status: string; note?: string }[]).map((c) => [c.key, c.status])).toEqual([
      ["ONLINE", "OK"],
      ["DSM", "OK"],
    ]);
    expect((entry.checks as { note?: string }[])[0].note).toContain("found by its plate TLC-145");
    expect(await lastBot("KBF")).toMatch(/^TLC-145 · Testing OK ✔/);
    // The screenshot is on the entry, and the chat message points at it.
    expect((await owner.attachment.findMany({ where: { entityId: entry.id } })).map((a) => a.slot)).toEqual(["IVEHICLE"]);
    expect((await owner.ndMessage.findUniqueOrThrow({ where: { id } })).entryId).toBe(entry.id);
  });

  it("the plate cannot be found: the COR code from the device number is used; a new screenshot is the next try", async () => {
    screen.next = iVehicle("XYZ-999", "9671526072601");
    const { db, user } = users.skp;
    await ndService.sendMessage(db, user, { site: "SKP", body: "" }, photo());
    let entry = (await screenEntry("COR-2601"))!;
    // The dummy COR-2601 fails DSM on the first try.
    expect(entry).toMatchObject({ testStatus: "NOT_OK", attempts: 1 });
    expect((entry.checks as { note?: string }[])[0].note).toContain("by its code COR-2601");
    expect(await lastBot("SKP")).toContain('send "check again" or "dobara"');
    await ndService.sendMessage(db, user, { site: "SKP", body: "dobara" });
    entry = (await screenEntry("COR-2601"))!;
    expect(entry).toMatchObject({ testStatus: "OK", attempts: 2 });
  });

  it("a tick that is not green: Not OK; dobara asks for a new screenshot; a green one passes", async () => {
    const { db, user } = users.kbf;
    screen.next = iVehicle("MNA-902", "9671526070902", ["RECORDING", "PLATFORM"]);
    await ndService.sendMessage(db, user, { site: "KBF", body: "" }, photo());
    let entry = (await screenEntry("MNA-902"))!;
    expect(entry).toMatchObject({ testStatus: "NOT_OK", attempts: 1 });
    const checks = entry.checks as { key: string; status: string; note?: string }[];
    expect(checks.map((c) => [c.key, c.status])).toEqual([
      ["ONLINE", "FAIL"],
      ["DSM", "WAIT"],
    ]);
    expect(checks[0].note).toBe("No green tick on the iVehicle screen: RECORDING, PLATFORM");
    expect(await lastBot("KBF")).toContain("send a new screenshot of the iVehicle main screen");

    await ndService.sendMessage(db, user, { site: "KBF", body: "MNA-902 dobara" });
    expect(await lastBot("KBF")).toMatch(/^MNA-902: send a new screenshot/);
    expect((await screenEntry("MNA-902"))!.attempts).toBe(1);

    screen.next = iVehicle("MNA-902", "9671526070902");
    await ndService.sendMessage(db, user, { site: "KBF", body: "" }, photo());
    entry = (await screenEntry("MNA-902"))!;
    // The same entry, its second try (the dummy MNA-902 fails "online" on DriveSense, but here the ticks decide).
    expect(entry).toMatchObject({ testStatus: "OK", attempts: 2 });
  });

  it("no trip waiting for its test: the bot says to add the vehicle first and makes no entry", async () => {
    screen.next = iVehicle("ABC-123", "9671526079999");
    const { db, user } = users.kbf;
    await ndService.sendMessage(db, user, { site: "KBF", body: "" }, photo());
    expect(await lastBot("KBF")).toBe(
      [
        "ABC-123 / COR-9999 · Not found ✖",
        "ABC-123 / COR-9999 is not on any trip.",
        "",
        "Please add the vehicle first, then send the screenshot again.",
        "",
        "I will look again by myself every 60 seconds, up to 3 times.",
      ].join("\n"),
    );
    expect(await screenEntry("ABC-123")).toBeNull();
  });

  it("looks again by itself for a vehicle not found, posting each look; the last one says so", async () => {
    const read = iVehicle("ABC-123", "9671526079999");
    screen.next = read;
    const { db, user } = users.kbf;
    await ndService.sendMessage(db, user, { site: "KBF", body: "" }, photo());
    const sent = (await ndService.messages(db, user, "KBF")).filter((m) => m.authorKind !== "BOT" && m.file).at(-1)!;
    const job = {
      db,
      companyId: user.companyId!,
      site: "KBF",
      read: read as Extract<IVehicleRead, { isIVehicle: true }>,
      names: ["ABC-123", "COR-9999"],
      messageId: sent.id,
      file: { id: sent.file!.id, kind: sent.file!.kind },
    };
    expect(await ndService.lookAgain(job, 1)).toBe("waiting");
    expect(await lastBot("KBF")).toMatch(/^ABC-123 \/ COR-9999 · Still not found ✖\nAutomatic look 1 of 3\.[\s\S]*Looking again in 60 seconds\.$/);
    expect(await ndService.lookAgain(job, 3)).toBe("not_found");
    expect(await lastBot("KBF")).toMatch(/^ABC-123 \/ COR-9999 · Still not found ✖\nAutomatic look 3 of 3\.[\s\S]*That was the last automatic look\.$/);
    expect(await screenEntry("ABC-123")).toBeNull();
  });

  it("an iVehicle screenshot whose numbers cannot be read asks for a clearer one", async () => {
    screen.next = iVehicle(null, null);
    await ndService.sendMessage(users.kbf.db, users.kbf.user, { site: "KBF", body: "" }, photo());
    expect(await lastBot("KBF")).toMatch(/^iVehicle screenshot · Not read ✖/);
  });

  it("the office's screenshot starts the test too; any other photo keeps the Bilty behaviour", async () => {
    screen.next = iVehicle("IDS-561", "9671526070561");
    await ndService.sendMessage(users.admin.db, users.admin.user, { site: "ISB/PSW", body: "" }, photo());
    expect(await screenEntry("IDS-561")).toMatchObject({ site: "ISB/PSW", testStatus: "OK" });

    screen.next = { isIVehicle: false };
    await ndService.sendMessage(users.kbf.db, users.kbf.user, { site: "KBF", body: "TLC-145 alerts" }, photo());
    const bilty = await owner.ndEntry.findFirst({ where: { companyId, vehicleNo: "TLC-145", note: "Asked in the ND chat" }, orderBy: { createdAt: "desc" } });
    expect((await owner.attachment.findMany({ where: { entityId: bilty!.id } })).map((a) => a.slot)).toEqual(["BILTY"]);
  });

  it("while the photo is read and tested the chat shows the bot working; afterwards it does not", async () => {
    const { db, user } = users.kbf;
    let during: unknown = "not read";
    screen.next = iVehicle("TLC-145", "9671526070145");
    screen.whileReading = () => (during = ndService.botStatus(user, "KBF"));
    await ndService.sendMessage(db, user, { site: "KBF", body: "" }, photo());
    expect(during).toEqual({ label: "Reading the photo" });
    expect(ndService.botStatus(user, "KBF")).toBeNull();
    expect(ndService.botStatus(users.skp.user, "SKP")).toBeNull();
  });
});
