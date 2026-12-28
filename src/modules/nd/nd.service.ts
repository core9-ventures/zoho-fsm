import "server-only";
import { after } from "next/server";
import type { Prisma } from "@prisma/client";
import type { CurrentUser } from "@/lib/auth";
import type { AppDb } from "@/lib/db";
import { dateRangeWhere } from "@/lib/date-range";
import { BadRequestError, ForbiddenError, NotFoundError } from "@/lib/errors";
import { paged, toSkipTake, type PagedResult } from "@/lib/pagination";
import {
  baseType,
  deleteStoredFile,
  isAudioType,
  isVideoType,
  nameForType,
  safeFileName,
  saveFile,
} from "@/lib/storage";
import { logger } from "@/lib/logger";
import { env } from "@/lib/env";
import { nullIfEmpty } from "@/lib/validation";
import {
  BOT_NAME,
  NO_ALERT_FIX,
  asksRetest,
  explainNoAlert,
  runDummyTest,
  testReply,
  vehicleInText,
  type TestOutcome,
} from "./nd.bot";
import {
  ND_ENTITY,
  completeConfig,
  ND_DEFAULT_CONFIG,
  type CreateNdEntryInput,
  type NdAuthorKind,
  type NdCheck,
  type NdEntryDto,
  type NdEntryListQuery,
  type NdEntrySlot,
  type NdFile,
  ND_DELETE_MINUTES,
  type NdMessageDto,
  type NdMessageInfo,
  type NdMessageInput,
  type NdMessageState,
  type NdTestConfig,
  type NdTestStatus,
  alarmLabel,
  ND_TAMPER_TYPES,
  type NdRunningTrip,
  type NdTamperWatch,
  ND_IVEHICLE_NOTE,
  ND_SILENT_DEFAULT_HOURS,
  ND_SILENT_HOURS,
  ND_SILENT_ONLINE_MINUTES,
  ND_SILENT_TYPES,
  type NdSilentTrip,
  type NdSilentWatch,
} from "./nd.schema";
import { runLiveTest } from "./nd.checks";
import { driveSenseAlerts } from "./nd.drivesense";
import { readIVehicleScreen, type IVehicleRead } from "./nd.ivehicle";
import { ndSource, ndSourceIsLive } from "./nd.data";
import { pkTimeAgo, siteName, vehicleKey, type NdSite, type NdVehicle } from "./nd.source";

/**
 * Non Dedicated (ND): vehicle test entries and the per-plant chat. Gate staff see only their own plants; Admin and
 * Dispatcher see every plant. Files (Bilty photo, second file, chat photos and voice notes) are attachments kept
 * exactly as sent.
 */

const companyOf = (actor: CurrentUser) => {
  if (!actor.companyId) throw new ForbiddenError("This action needs a company account.");
  return actor.companyId;
};

/** The plants the company follows (ND > Site coverage); null: every plant. */
async function trackedSites(db: AppDb): Promise<string[] | null> {
  const rule = await db.ndFixedRule.findFirst({ select: { trackedSites: true } });
  return rule?.trackedSites.length ? rule.trackedSites : null;
}

/** The plants this person may use: the tracked ones, and for gate staff only their own of those. null: every plant. */
async function ownSites(db: AppDb, actor: CurrentUser): Promise<string[] | null> {
  const tracked = await trackedSites(db);
  if (actor.role !== "GATE_STAFF") return tracked;
  const me = await db.user.findFirst({ where: { id: actor.id }, select: { ndSites: true } });
  if (!me?.ndSites.length) throw new ForbiddenError("Your account has no plant yet. Ask an admin to set it on your user.");
  const own = tracked ? me.ndSites.filter((s) => tracked.includes(s)) : me.ndSites;
  if (!own.length) throw new ForbiddenError("Your plant is not tracked now. Ask an admin to turn it on under Tracked plants.");
  return own;
}

/** A Prisma filter on `site` for these plants (nothing when the user sees all). */
const siteFilter = (own: string[] | null) => (own ? { site: { in: own } } : {});

/** The plant asked for, if this user may use it. */
async function siteOrThrow(db: AppDb, actor: CurrentUser, site: string): Promise<string> {
  const own = await ownSites(db, actor);
  if (own && !own.includes(site)) throw new ForbiddenError(actor.role === "GATE_STAFF" ? "You can only use the plants of your account." : "This plant is not tracked.");
  if (!(await ndSource.sites()).some((s) => s.code === site))
    throw new BadRequestError("Choose a plant from the list.", { site: ["Choose a plant from the list."] });
  return site;
}

const authorKindOf = (actor: CurrentUser): NdAuthorKind => (actor.role === "GATE_STAFF" ? "GATE" : "TEAM");

/** Is this message the user's own? (Bot messages are stamped with the gate user who started them, so never.) */
const ownMessage = (actor: CurrentUser, m: { createdById: string | null; authorKind: string }) =>
  m.authorKind !== "BOT" && m.createdById === actor.id;

/** How many people have read each message. */
async function readCounts(db: AppDb, ids: string[]): Promise<Map<string, number>> {
  if (ids.length === 0) return new Map();
  const groups = await db.ndMessageRead.groupBy({ by: ["messageId"], where: { messageId: { in: ids } }, _count: true });
  return new Map(groups.map((g) => [g.messageId, g._count]));
}

function kindOf(type: string) {
  if (type.startsWith("image/")) return "PHOTO" as const;
  if (isVideoType(type)) return "VIDEO" as const;
  if (isAudioType(type)) return "AUDIO" as const;
  return "DOCUMENT" as const;
}

const fileSelect = { id: true, fileName: true, contentType: true, kind: true, slot: true, entityId: true } as const;

async function attach(db: AppDb, companyId: string, entityType: string, entityId: string, file: File, slot?: string) {
  const type = baseType(file.type);
  const stored = await saveFile(companyId, file, { compress: true });
  try {
    return await db.attachment.create({
      data: {
        companyId,
        entityType,
        entityId,
        fileName: nameForType(safeFileName(file.name || "file"), stored.contentType),
        storageKey: stored.key,
        thumbKey: stored.thumbKey ?? null,
        contentType: stored.contentType,
        sizeBytes: stored.size,
        kind: kindOf(type),
        slot: slot ?? null,
      },
      select: fileSelect,
    });
  } catch (e) {
    await deleteStoredFile(stored.key).catch(() => undefined);
    if (stored.thumbKey) await deleteStoredFile(stored.thumbKey).catch(() => undefined);
    throw e;
  }
}

const toFile = (a: {
  id: string;
  fileName: string;
  contentType: string | null;
  kind: string;
  slot: string | null;
}): NdFile => ({
  id: a.id,
  fileName: a.fileName,
  contentType: a.contentType,
  kind: a.kind,
  slot: a.slot,
});

type EntryRow = Prisma.NdEntryGetPayload<object>;

function toEntryDto(r: EntryRow, files: NdFile[]): NdEntryDto {
  return {
    id: r.id,
    site: r.site,
    siteName: siteName(r.site),
    vehicleNo: r.vehicleNo,
    transporter: r.transporter,
    deviceId: r.deviceId,
    note: r.note,
    testStatus: r.testStatus as NdTestStatus,
    checks: (Array.isArray(r.checks) ? r.checks : []) as unknown as NdCheck[],
    result: r.result,
    attempts: r.attempts,
    testedAt: r.testedAt?.toISOString() ?? null,
    createdAt: r.createdAt.toISOString(),
    files,
  };
}

async function filesOf(db: AppDb, entityType: string, ids: string[]) {
  if (ids.length === 0) return new Map<string, NdFile[]>();
  const rows = await db.attachment.findMany({
    where: { entityType, entityId: { in: ids } },
    orderBy: { createdAt: "asc" },
    select: fileSelect,
  });
  const map = new Map<string, NdFile[]>();
  for (const a of rows) map.set(a.entityId, [...(map.get(a.entityId) ?? []), toFile(a)]);
  return map;
}

/** The same stored file shown in a second place (an entry's Bilty photo also in the chat, and the other way round). */
async function copyFile(db: AppDb, attachmentId: string, entityType: string, entityId: string, slot: string) {
  const a = await db.attachment.findFirstOrThrow({ where: { id: attachmentId } });
  await db.attachment.create({
    data: {
      companyId: a.companyId,
      entityType,
      entityId,
      fileName: a.fileName,
      storageKey: a.storageKey,
      thumbKey: a.thumbKey,
      contentType: a.contentType,
      sizeBytes: a.sizeBytes,
      kind: a.kind,
      slot,
    },
  });
}

async function botSays(db: AppDb, companyId: string, site: string, body: string, entryId?: string) {
  await db.ndMessage.create({
    data: { companyId, site, authorKind: "BOT", authorName: BOT_NAME, body, entryId: entryId ?? null },
  });
}

/**
 * What the bot is busy with in each plant's chat ("Reading the photo", "Testing JZ-8115"), shown there as an animated
 * "ND Bot is testing…" bubble. Kept in memory (one web server); an entry older than 3 minutes is ignored.
 */
const g = globalThis as unknown as { __ndBotBusy?: Map<string, { label: string; until: number; token: symbol }> };
const botBusy = (g.__ndBotBusy ??= new Map());

/** Marks the bot busy in a plant's chat; call the returned function when done (a later mark replaces this one). */
function botWorking(companyId: string, site: string, label: string): () => void {
  const key = `${companyId}:${site}`;
  const token = Symbol(label);
  botBusy.set(key, { label, until: Date.now() + 180_000, token });
  return () => {
    if (botBusy.get(key)?.token === token) botBusy.delete(key);
  };
}

/** The company's ND test settings (the defaults until an admin saves them). */
async function testConfig(db: AppDb): Promise<NdTestConfig> {
  const row = await db.ndTestConfig.findFirst({
    select: {
      maxTries: true,
      windowMinutes: true,
      autoRetries: true,
      autoRetrySeconds: true,
      autoRetryMessages: true,
      checks: true,
    },
  });
  return completeConfig(row);
}

const settingOf = (config: NdTestConfig, key: NdCheck["key"]) =>
  config.checks.find((c) => c.key === key) ?? ND_DEFAULT_CONFIG.checks.find((c) => c.key === key)!;

type ScreenRead = Extract<IVehicleRead, { isIVehicle: true }>;
const SEND_SCREEN = "When it is fixed, send a new screenshot of the iVehicle main screen.";

/** "Vehicle online" from the four ticks on an iVehicle screenshot (`foundAs`: how the vehicle was found on DriveSense). */
function onlineFromScreen(config: NdTestConfig, read: ScreenRead, foundAs: string): NdCheck {
  const setting = settingOf(config, "ONLINE");
  const notGreen = read.ticks.filter((t) => t.ok === false).map((t) => t.label);
  const unread = read.ticks.filter((t) => t.ok === null).map((t) => t.label);
  if (!notGreen.length && !unread.length)
    return {
      key: "ONLINE",
      label: setting.label,
      status: "OK",
      note: `All four ticks green on the iVehicle screen · ${foundAs}`,
    };
  const note = [
    notGreen.length ? `No green tick on the iVehicle screen: ${notGreen.join(", ")}` : "",
    unread.length ? `Could not be read on the screenshot: ${unread.join(", ")}` : "",
  ]
    .filter(Boolean)
    .join(". ");
  const fix = notGreen.length
    ? setting.fix?.trim() || "Ask the Core9 team."
    : "Send a clear screenshot of the iVehicle main screen.";
  return { key: "ONLINE", label: setting.label, status: "FAIL", note, fix };
}

/**
 * The test of an entry started by an iVehicle screenshot: "Vehicle online" comes from the screenshot's four ticks;
 * when they are all green, only the DSM check runs (live on DriveSense, or the dummy).
 */
async function screenOutcome(
  vehicleNo: string,
  attempt: number,
  config: NdTestConfig,
  online: NdCheck,
): Promise<TestOutcome> {
  const dsm = { ...settingOf(config, "DSM"), enabled: true };
  if (online.status !== "OK")
    return {
      status: attempt >= config.maxTries ? "ESCALATED" : "NOT_OK",
      checks: [
        online,
        { key: "DSM", label: dsm.label, status: "WAIT", note: "Checked once all four ticks are green." },
      ],
      result: `${online.label}: ${online.note}. Fix: ${online.fix}`,
    };
  const only: NdTestConfig = { ...config, checks: [dsm] };
  const o = ndSourceIsLive()
    ? await runLiveTest(vehicleNo, attempt, only)
    : runDummyTest(await ndSource.vehicle(vehicleNo), attempt, only);
  const outcome: TestOutcome = { ...o, checks: [online, ...o.checks] };
  explainNoAlert(outcome);
  return outcome;
}

/**
 * Runs the vehicle test once more on an entry (live on DriveSense, or the dummy) and posts the result in the plant's
 * chat. An entry started by an iVehicle screenshot takes "Vehicle online" from `online` (a new screenshot) or from its
 * last test; while its ticks were not all green, only a new screenshot can test it again.
 */
async function test(db: AppDb, companyId: string, entry: EntryRow, online?: NdCheck): Promise<TestOutcome> {
  const done = botWorking(companyId, entry.site, `Testing ${entry.vehicleNo}`);
  try {
    return await runTest(db, companyId, entry, online);
  } finally {
    done();
  }
}

/** The "Vehicle online" result of an entry's last test (an iVehicle screenshot test takes it from the screenshot). */
const lastOnline = (entry: EntryRow) =>
  ((Array.isArray(entry.checks) ? entry.checks : []) as unknown as NdCheck[]).find((c) => c.key === "ONLINE");

/** The test of an entry, live on DriveSense or the dummy (`online`: the screenshot's ticks, for a screenshot test). */
async function outcomeOf(entry: EntryRow, attempt: number, config: NdTestConfig, online?: NdCheck): Promise<TestOutcome> {
  if (entry.note === ND_IVEHICLE_NOTE && online) return screenOutcome(entry.vehicleNo, attempt, config, online);
  return ndSourceIsLive()
    ? runLiveTest(
        entry.vehicleNo,
        attempt,
        config,
        (await ndSource.vehicle(entry.vehicleNo).catch(() => undefined))?.deviceId,
      )
    : runDummyTest(await ndSource.vehicle(entry.vehicleNo), attempt, config);
}

/**
 * A failed test that waiting can fix, so the bot checks again by itself: only the alerts, their videos or "Vehicle
 * online" failed. Not the account, the camera angle or a screenshot's ticks (those need someone to act).
 */
function canWait(outcome: TestOutcome, fromScreen: boolean): boolean {
  if (outcome.status !== "NOT_OK") return false;
  const failed = outcome.checks.filter((c) => c.status === "FAIL");
  return !!failed.length && failed.every((c) => c.key === "DSM" || c.key === "ADAS" || (c.key === "ONLINE" && !fromScreen));
}

/** Automatic re-checks waiting to run, by entry. Kept in memory (one web server); a restart drops them. */
const ga = globalThis as unknown as { __ndAutoChecks?: Map<string, ReturnType<typeof setTimeout>> };
const autoChecks = (ga.__ndAutoChecks ??= new Map());

function cancelAutoCheck(entryId: string) {
  const timer = autoChecks.get(entryId);
  if (timer) clearTimeout(timer);
  autoChecks.delete(entryId);
}

/** Runs automatic check `n` of an entry's failed try `attempt` after the configured wait (not in tests). */
function scheduleAutoCheck(db: AppDb, companyId: string, entryId: string, attempt: number, n: number, seconds: number) {
  cancelAutoCheck(entryId);
  if (env.NODE_ENV === "test") return;
  const timer = setTimeout(() => {
    autoCheck(db, companyId, entryId, attempt, n).catch((err) => logger.error({ err, entryId }, "nd.auto_check.failed"));
  }, seconds * 1000);
  timer.unref?.();
  autoChecks.set(entryId, timer);
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/**
 * Automatic check `n` after a failed try: the test runs again without counting as a try, and each result is posted in
 * the chat (passed; still failing with the next check's time; or the last check). Skipped when the entry was tested
 * again by hand (or passed) meanwhile.
 */
async function autoCheck(
  db: AppDb,
  companyId: string,
  entryId: string,
  attempt: number,
  n: number,
): Promise<"skipped" | "waiting" | TestOutcome["status"]> {
  autoChecks.delete(entryId);
  const entry = await db.ndEntry.findFirst({ where: { id: entryId } });
  if (!entry || entry.testStatus !== "NOT_OK" || entry.attempts !== attempt) return "skipped";
  const config = await testConfig(db);
  const fromScreen = entry.note === ND_IVEHICLE_NOTE;
  const online = fromScreen ? lastOnline(entry) : undefined;
  if (fromScreen && online?.status !== "OK") return "skipped";
  const done = botWorking(companyId, entry.site, `Checking ${entry.vehicleNo} again`);
  let outcome: TestOutcome;
  try {
    outcome = await outcomeOf(entry, attempt, config, online);
  } finally {
    done();
  }
  // A test by hand started while this one ran: its answer counts.
  const now = await db.ndEntry.findFirst({ where: { id: entryId }, select: { attempts: true, testStatus: true } });
  if (!now || now.attempts !== attempt || now.testStatus !== "NOT_OK") return "skipped";
  await db.ndEntry.update({
    where: { id: entryId },
    data: {
      testStatus: outcome.status,
      checks: outcome.checks as unknown as Prisma.InputJsonValue,
      result: outcome.result,
      testedAt: new Date(),
    },
  });
  if (outcome.status === "OK") {
    await botSays(
      db,
      companyId,
      entry.site,
      `${testReply(entry.vehicleNo, outcome, attempt, config.maxTries)}\nPassed on automatic check ${n}.`,
      entryId,
    );
    return "OK";
  }
  const more = n < config.autoRetries && canWait(outcome, fromScreen);
  // With "a message for every try" on, every automatic check posts its result; off, only the last one does.
  if (config.autoRetryMessages || !more)
    await botSays(
      db,
      companyId,
      entry.site,
      testReply(
        entry.vehicleNo,
        outcome,
        attempt,
        config.maxTries,
        !config.autoRetryMessages
          ? `Checked again by myself ${plural(n, "time")}, still not OK. When it is fixed, send "check again" or "dobara".`
          : more
            ? `Automatic check ${n} of ${config.autoRetries}. Checking again in ${config.autoRetrySeconds} seconds.`
            : `Automatic check ${n} of ${Math.max(n, config.autoRetries)}, still not OK. That was the last automatic check. When it is fixed, send "check again" or "dobara".`,
      ),
      entryId,
    );
  if (more) {
    scheduleAutoCheck(db, companyId, entryId, attempt, n + 1, config.autoRetrySeconds);
    return "waiting";
  }
  return outcome.status;
}

async function runTest(db: AppDb, companyId: string, entry: EntryRow, online?: NdCheck): Promise<TestOutcome> {
  // A test by hand replaces any automatic check still waiting.
  cancelAutoCheck(entry.id);
  const attempt = entry.attempts + 1;
  const config = await testConfig(db);
  const fromScreen = entry.note === ND_IVEHICLE_NOTE;
  let outcome: TestOutcome;
  if (fromScreen) {
    const last = online ?? lastOnline(entry);
    if (!last || (!online && last.status !== "OK")) {
      await botSays(
        db,
        companyId,
        entry.site,
        `${entry.vehicleNo}: send a new screenshot of the iVehicle main screen. All four (GPS location, Network status, Recording, Platform Connection) must show a green tick.`,
        entry.id,
      );
      return { status: entry.testStatus as TestOutcome["status"], checks: [], result: entry.result };
    }
    outcome = await outcomeOf(entry, attempt, config, last);
  } else {
    outcome = await outcomeOf(entry, attempt, config);
  }
  await db.ndEntry.update({
    where: { id: entry.id },
    data: {
      testStatus: outcome.status,
      checks: outcome.checks as unknown as Prisma.InputJsonValue,
      result: outcome.result,
      attempts: attempt,
      testedAt: new Date(),
    },
  });
  const ticksFailed = fromScreen && outcome.checks.some((c) => c.key === "ONLINE" && c.status !== "OK");
  const noAlert = fromScreen && outcome.checks.some((c) => c.key === "DSM" && c.fix === NO_ALERT_FIX);
  const auto = !ticksFailed && config.autoRetries > 0 && canWait(outcome, fromScreen);
  const again = ticksFailed
    ? SEND_SCREEN
    : auto
      ? `I will check again by myself every ${config.autoRetrySeconds} seconds, up to ${plural(config.autoRetries, "time")}. You can also send "check again" or "dobara" once ${noAlert ? "the alert is made" : "it is fixed"}.`
      : noAlert
        ? 'Once the alert is made, send "check again" or "dobara".'
        : undefined;
  await botSays(
    db,
    companyId,
    entry.site,
    testReply(entry.vehicleNo, outcome, attempt, config.maxTries, again),
    entry.id,
  );
  if (auto) scheduleAutoCheck(db, companyId, entry.id, attempt, 1, config.autoRetrySeconds);
  return outcome;
}

type ScreenVehicle = { vehicle: NdVehicle; foundAs: string } | { problem: string[] };

/**
 * The vehicle on an iVehicle screenshot, among the trips still "Created" (the vehicles waiting for their test): by its
 * licence plate, then by its code (COR- and the last 4 digits of the device number), then by the device number. Not
 * there: finds out why, so the bot can say what to fix — the trip has already started, the vehicle is on DriveSense
 * with no Created trip (DriveSense licence API Vehicle/GetVehicleDetailsWithPosition), its device is on another
 * vehicle in DriveSense (Vehicle/GetVehicleLatestPositionByDeviceId), or it is not on DriveSense at all.
 * Throws when DriveSense cannot be reached.
 */
async function vehicleOnScreen(read: ScreenRead, names: string[]): Promise<ScreenVehicle> {
  const byNames = (list: NdVehicle[]) => {
    for (const n of names) {
      const v = list.find((x) => vehicleKey(x.vehicleNo) === vehicleKey(n));
      if (v) return { v, n };
    }
    const v = read.deviceId ? list.find((x) => x.deviceId.replace(/\D/g, "") === read.deviceId) : undefined;
    return v ? { v, n: null } : null;
  };
  const how = (n: string | null) =>
    n === null ? `found by its device ${read.deviceId}` : `found by its ${n === read.plate ? "plate" : "code"} ${n}`;
  const created = byNames(await ndSource.vehicles());
  if (created) return { vehicle: created.v, foundAs: how(created.n) };

  const shown = names.join(" / ");
  const again = "then send the screenshot again.";
  const running = byNames(await ndSource.runningVehicles());
  if (running)
    return {
      problem: [
        `${running.v.vehicleNo} is already on a trip in progress${running.v.trip?.id ? ` (trip ${running.v.trip.id})` : ""} at ${siteName(running.v.site)}.`,
        "The test is done before the trip starts, so it cannot be tested now. Ask the Core9 team if this trip should not have started.",
      ],
    };
  if (!ndSourceIsLive())
    return { problem: [`${shown} is not on any trip.`, "", `Please add the vehicle first, ${again}`] };

  for (const n of names)
    if (await driveSenseAlerts.vehicleStatus(n))
      return {
        problem: [
          `${n} is on DriveSense, but it has no trip waiting for its test (Created) for yesterday, today or tomorrow.`,
          "",
          `Please create its trip in TMS first (or check the vehicle number on the trip), ${again}`,
        ],
      };
  // undefined: DriveSense did not answer for the device, so nothing is said about it.
  let plate: string | null | undefined = null;
  if (read.deviceId) {
    plate = await driveSenseAlerts.plateOfDevice(read.deviceId);
    if (plate) {
      // The device is on another vehicle number in DriveSense: test that vehicle if its trip is waiting.
      const v = await ndSource.vehicle(plate);
      if (v) return { vehicle: v, foundAs: `found by its device ${read.deviceId} (on ${plate} in DriveSense)` };
      return {
        problem: [
          `Device ${read.deviceId} is on ${plate} in DriveSense, not on ${shown}, and ${plate} has no trip waiting for its test (Created).`,
          "",
          `Please correct the vehicle number (in iVehicle or in DriveSense) and create its trip in TMS, ${again}`,
        ],
      };
    }
  }
  return {
    problem: [
      `${shown} is not on DriveSense${read.deviceId && plate === null ? `, and device ${read.deviceId} is not linked to any vehicle there` : ""}.`,
      "",
      `Please add the vehicle first: add it on DriveSense${read.deviceId ? ` and link device ${read.deviceId}` : ""}, create its trip in TMS, ${again}`,
    ],
  };
}

/** An iVehicle screenshot being worked on: where it was sent and what was read on it. */
export type ScreenJob = {
  db: AppDb;
  companyId: string;
  site: string;
  read: ScreenRead;
  names: string[];
  messageId: string;
  file: { id: string; kind: string };
};

const lookupKey = (companyId: string, site: string, names: string[]) =>
  `lookup:${companyId}:${site}:${names.map(vehicleKey).join("/")}`;

/** The vehicle on a screenshot, or null when DriveSense cannot be reached. */
async function findOnScreen(read: ScreenRead, names: string[]): Promise<ScreenVehicle | null> {
  try {
    return await vehicleOnScreen(read, names);
  } catch (err) {
    logger.warn({ err }, "nd.ivehicle.drivesense_unreachable");
    return null;
  }
}

/** Starts (or continues) the test of the vehicle found on an iVehicle screenshot. */
async function startScreenTest(job: ScreenJob, found: { vehicle: NdVehicle; foundAs: string }) {
  const { db, companyId, site, read, messageId, file } = job;
  const config = await testConfig(db);
  const online = onlineFromScreen(config, read, found.foundAs);
  // A new screenshot of a vehicle whose screenshot test has not passed yet is its next try.
  const open = await db.ndEntry.findFirst({
    where: {
      site,
      vehicleNo: found.vehicle.vehicleNo,
      note: ND_IVEHICLE_NOTE,
      testStatus: { in: ["WAITING", "NOT_OK", "ESCALATED"] },
    },
    orderBy: { createdAt: "desc" },
  });
  const v = found.vehicle;
  const entry =
    open ??
    (await db.ndEntry.create({
      data: {
        companyId,
        site,
        vehicleNo: v.vehicleNo,
        transporter: v.transporter,
        deviceId: v.deviceId !== "—" ? v.deviceId : read.deviceId,
        note: ND_IVEHICLE_NOTE,
      },
    }));
  await db.ndMessage.update({ where: { id: messageId }, data: { entryId: entry.id } });
  await copyFile(db, file.id, ND_ENTITY.ENTRY, entry.id, "IVEHICLE");
  await test(db, companyId, entry, online);
}

/** Looks for a screenshot's vehicle again after the configured wait (not in tests). */
function scheduleLookup(job: ScreenJob, n: number, seconds: number) {
  const key = lookupKey(job.companyId, job.site, job.names);
  cancelAutoCheck(key);
  if (env.NODE_ENV === "test") return;
  const timer = setTimeout(() => {
    lookAgain(job, n).catch((err) => logger.error({ err, key }, "nd.auto_lookup.failed"));
  }, seconds * 1000);
  timer.unref?.();
  autoChecks.set(key, timer);
}

/**
 * Automatic look-up `n` for a screenshot whose vehicle was not found (for example its trip was not created yet in
 * TMS). Found: its test starts. Still not found: says so, and when to look next (or that it was the last look).
 */
async function lookAgain(job: ScreenJob, n: number): Promise<"found" | "waiting" | "not_found"> {
  autoChecks.delete(lookupKey(job.companyId, job.site, job.names));
  const config = await testConfig(job.db);
  const label = job.names.join(" / ");
  const done = botWorking(job.companyId, job.site, `Looking for ${job.names[0]} again`);
  let found: ScreenVehicle | null;
  try {
    found = await findOnScreen(job.read, job.names);
  } finally {
    done();
  }
  if (found && !("problem" in found)) {
    await startScreenTest(job, found);
    return "found";
  }
  const more = n < config.autoRetries;
  // With "a message for every try" on, every automatic look says what it found; off, only the last one does.
  if (config.autoRetryMessages || !more)
    await botSays(
      job.db,
      job.companyId,
      job.site,
      [
        `${label} · Still not found ✖`,
        config.autoRetryMessages ? `Automatic look ${n} of ${Math.max(n, config.autoRetries)}.` : `Looked again by myself ${plural(n, "time")}.`,
        ...(found ? found.problem : ["DriveSense could not be reached."]),
        ...(config.autoRetryMessages
          ? ["", more ? `Looking again in ${config.autoRetrySeconds} seconds.` : "That was the last automatic look."]
          : []),
      ].join("\n"),
    );
  if (more) {
    scheduleLookup(job, n + 1, config.autoRetrySeconds);
    return "waiting";
  }
  return "not_found";
}

/** Runs `fn` after the answer has been sent (Next.js `after`), or at once outside a request (tests, scripts). */
async function later(fn: () => Promise<void>): Promise<void> {
  const run = () => fn().catch((err) => logger.error({ err }, "nd.bot.failed"));
  try {
    after(run);
  } catch {
    await run();
  }
}

export const ndService = {
  /** The ND test settings as they apply now. */
  testConfig: (db: AppDb) => testConfig(db),

  /** Automatic look-up `n` for a screenshot whose vehicle was not found (run by a timer; called directly by the tests). */
  lookAgain: (job: ScreenJob, n: number) => lookAgain(job, n),

  /** Automatic check `n` of an entry's failed try `attempt` (run by a timer; called directly by the tests). */
  autoCheck: (db: AppDb, companyId: string, entryId: string, attempt: number, n: number) =>
    autoCheck(db, companyId, entryId, attempt, n),

  /** Admin saves the ND test settings; they apply to the next test. */
  async saveTestConfig(db: AppDb, actor: CurrentUser, input: NdTestConfig): Promise<NdTestConfig> {
    const companyId = companyOf(actor);
    const data = {
      maxTries: input.maxTries,
      windowMinutes: input.windowMinutes,
      autoRetries: input.autoRetries,
      autoRetrySeconds: input.autoRetrySeconds,
      autoRetryMessages: input.autoRetryMessages,
      checks: input.checks as unknown as Prisma.InputJsonValue,
      updatedById: actor.id,
    };
    await db.ndTestConfig.upsert({ where: { companyId }, create: { companyId, ...data }, update: data });
    return completeConfig(input);
  },

  /** Back to the defaults. */
  resetTestConfig(db: AppDb, actor: CurrentUser): Promise<NdTestConfig> {
    return ndService.saveTestConfig(db, actor, ND_DEFAULT_CONFIG);
  },

  /**
   * Tamper watch: the vehicles on a trip in progress and their tamper alerts since each trip started (at most the
   * last 3 days). If DriveSense cannot be read, `error` says so and the page shows what it has.
   */
  async tamperWatch(db: AppDb, actor: CurrentUser, site?: string): Promise<NdTamperWatch> {
    const own = await ownSites(db, actor);
    // Gate staff: the plant asked for if it is one of theirs; with several plants and none asked, all of theirs.
    const plant = own ? (site && own.includes(site) ? site : own.length === 1 ? own[0] : undefined) : site;
    let vehicles;
    try {
      vehicles = (await ndSource.runningVehicles(plant)).filter((v) => !own || own.includes(v.site));
    } catch (err) {
      return { trips: [], error: err instanceof Error ? err.message : "The trips could not be loaded." };
    }
    const floor = pkTimeAgo(3 * 24 * 60);
    const startOf = (s: string | null | undefined) => (s && s > floor ? s : floor);
    const trips: NdRunningTrip[] = vehicles.map((v) => ({
      vehicleNo: v.vehicleNo,
      site: v.site,
      transporter: v.transporter,
      deviceId: v.deviceId,
      poNo: v.trip?.poNo ?? null,
      startedAt: v.trip?.startedAt ?? null,
      alerts: [],
    }));
    if (!trips.length) return { trips, error: null };
    const since = trips.map((t) => startOf(t.startedAt)).sort()[0];
    let error: string | null = null;
    try {
      const alerts = await ndSource.alertList(
        trips.map((t) => t.vehicleNo),
        ND_TAMPER_TYPES,
        since,
      );
      const byVehicle = new Map(trips.map((t) => [vehicleKey(t.vehicleNo), t]));
      for (const a of alerts) {
        const trip = byVehicle.get(vehicleKey(a.vehicleNo));
        // Only alerts during this trip count.
        if (!trip || a.at < startOf(trip.startedAt)) continue;
        trip.alerts.push({
          alarmNo: a.alarmNo,
          vehicleNo: trip.vehicleNo,
          alarmType: a.alarmType,
          name: alarmLabel(a.alarmType, a.name),
          at: a.at,
          markedTampered: (a.subType ?? "").toLowerCase() === "tampered",
          location: a.location,
        });
      }
    } catch (err) {
      error = err instanceof Error ? err.message : "The alerts could not be loaded.";
    }
    for (const t of trips) t.alerts.sort((x, y) => y.at.localeCompare(x.at));
    // Vehicles with alerts first (newest alert first), then the rest by vehicle number.
    trips.sort((a, b) => {
      const la = a.alerts[0]?.at ?? "";
      const lb = b.alerts[0]?.at ?? "";
      if (la !== lb) return lb.localeCompare(la);
      return a.vehicleNo.localeCompare(b.vehicleNo);
    });
    return { trips, error };
  },

  /**
   * Zero alerts (Tamper watch): the vehicles on a trip in progress for at least `hours` with no alert of any kind
   * since the trip started (at most the last 3 days are read). Online ones are `silent`; offline ones are listed apart
   * (an Offline watch case). Each shows its newest ND test from the 2 days before the trip.
   */
  async silentWatch(db: AppDb, actor: CurrentUser, site?: string, hours: number = ND_SILENT_DEFAULT_HOURS): Promise<NdSilentWatch> {
    if (!(ND_SILENT_HOURS as readonly number[]).includes(hours)) hours = ND_SILENT_DEFAULT_HOURS;
    const own = await ownSites(db, actor);
    const plant = own ? (site && own.includes(site) ? site : own.length === 1 ? own[0] : undefined) : site;
    const empty = (error: string | null, checked = 0): NdSilentWatch => ({ hours, silent: [], offline: [], checked, error });
    let vehicles: NdVehicle[];
    try {
      vehicles = (await ndSource.runningVehicles(plant)).filter((v) => !own || own.includes(v.site));
    } catch (err) {
      return empty(err instanceof Error ? err.message : "The trips could not be loaded.");
    }
    const pkMs = (s: string) => new Date(`${s.replace(" ", "T")}+05:00`).getTime();
    const floor = pkTimeAgo(3 * 24 * 60);
    const now = Date.now();
    const long = vehicles.filter((v) => v.trip?.startedAt && now - pkMs(v.trip.startedAt) >= hours * 3_600_000);
    if (!long.length) return empty(null);
    const startOf = (v: NdVehicle) => (v.trip!.startedAt! > floor ? v.trip!.startedAt! : floor);
    const since = long.map(startOf).sort()[0];

    let latest: Map<string, string | null>;
    try {
      latest = await ndSource.latestAlerts(
        long.map((v) => v.vehicleNo),
        ND_SILENT_TYPES,
        since,
      );
    } catch (err) {
      return empty(err instanceof Error ? err.message : "The alerts could not be loaded.", long.length);
    }
    // No alert in the window, or the newest one is from before this trip.
    const quiet = long.filter((v) => {
      const k = vehicleKey(v.vehicleNo);
      if (!latest.has(k)) return true;
      const at = latest.get(k);
      return !!at && at < startOf(v);
    });
    if (!quiet.length) return empty(null, long.length);

    const [positions, entries] = await Promise.all([
      ndSource.lastPositions(quiet.map((v) => v.vehicleNo)).catch(() => new Map<string, Date | null>()),
      db.ndEntry.findMany({
        where: { createdAt: { gte: new Date(pkMs(since) - 48 * 3_600_000) } },
        select: { id: true, vehicleNo: true, testStatus: true, createdAt: true },
        orderBy: { createdAt: "desc" },
        take: 5000,
      }),
    ]);
    const rows: NdSilentTrip[] = quiet.map((v) => {
      const k = vehicleKey(v.vehicleNo);
      const started = pkMs(v.trip!.startedAt!);
      const pos = positions.get(k);
      const test = entries.find(
        (e) =>
          vehicleKey(e.vehicleNo) === k &&
          e.createdAt.getTime() <= started + 30 * 60_000 &&
          e.createdAt.getTime() >= started - 48 * 3_600_000,
      );
      return {
        vehicleNo: v.vehicleNo,
        site: v.site,
        transporter: v.transporter,
        deviceId: v.deviceId,
        poNo: v.trip?.poNo ?? null,
        startedAt: v.trip!.startedAt!,
        hoursRunning: Math.floor((now - started) / 3_600_000),
        lastAlertAt: latest.get(k) ?? null,
        lastPositionAt: pos ? pos.toISOString() : null,
        online: pos === undefined ? null : pos !== null && now - pos.getTime() <= ND_SILENT_ONLINE_MINUTES * 60_000,
        test: test ? { entryId: test.id, status: test.testStatus as NdTestStatus, at: test.createdAt.toISOString() } : null,
      };
    });
    rows.sort((a, b) => b.hoursRunning - a.hoursRunning || a.vehicleNo.localeCompare(b.vehicleNo));
    return {
      hours,
      silent: rows.filter((r) => r.online !== false),
      offline: rows.filter((r) => r.online === false),
      checked: long.length,
      error: null,
    };
  },

  /** The plants this user may use (gate staff: only their own). */
  /** Every plant, with the tracked ones (Tracked sites page). A tracked plant the source no longer lists is kept. */
  async siteChoices(db: AppDb): Promise<{ sites: NdSite[]; tracked: string[] }> {
    const [all, tracked] = await Promise.all([ndSource.sites(), trackedSites(db)]);
    const gone = (tracked ?? []).filter((code) => !all.some((s) => s.code === code));
    return { sites: [...all, ...gone.map((code) => ({ code, name: siteName(code) }))], tracked: tracked ?? [] };
  },

  /** Saves the tracked plants (empty: every plant). Nothing is deleted: an untracked plant is only hidden. */
  async saveTrackedSites(db: AppDb, actor: CurrentUser, codes: string[]) {
    if (!actor.companyId) throw new BadRequestError("Sign in to a company first.");
    const known = new Set((await this.siteChoices(db)).sites.map((s) => s.code));
    const wrong = codes.filter((c) => !known.has(c));
    if (wrong.length) throw new BadRequestError(`Not on the plant list: ${wrong.join(", ")}.`);
    const data = { trackedSites: [...new Set(codes)], updatedById: actor.id };
    await db.ndFixedRule.upsert({
      where: { companyId: actor.companyId },
      create: { companyId: actor.companyId, ...data },
      update: data,
    });
  },

  /** Why this person cannot use ND yet (no plant, or a plant that is not followed), in words for them; null when they can. */
  async plantProblem(db: AppDb, actor: CurrentUser): Promise<string | null> {
    try {
      await ownSites(db, actor);
      return null;
    } catch (err) {
      if (err instanceof ForbiddenError) return err.message;
      throw err;
    }
  },

  async sites(db: AppDb, actor: CurrentUser): Promise<NdSite[]> {
    const own = await ownSites(db, actor);
    const all = await ndSource.sites();
    return own ? all.filter((s) => own.includes(s.code)) : all;
  },

  async listEntries(db: AppDb, actor: CurrentUser, q: NdEntryListQuery): Promise<PagedResult<NdEntryDto>> {
    const own = await ownSites(db, actor);
    const search = q.search?.trim();
    const where: Prisma.NdEntryWhereInput = {
      AND: [
        q.site ? (own && !own.includes(q.site) ? { site: { in: [] } } : { site: q.site }) : siteFilter(own),
        q.status ? { testStatus: q.status } : {},
        search
          ? {
              OR: [
                { vehicleNo: { contains: search, mode: "insensitive" } },
                { transporter: { contains: search, mode: "insensitive" } },
                { deviceId: { contains: search, mode: "insensitive" } },
              ],
            }
          : {},
        await dateRangeWhere(db, q, "createdAt"),
      ],
    };
    const [rows, total] = await Promise.all([
      db.ndEntry.findMany({ where, orderBy: { createdAt: "desc" }, ...toSkipTake(q) }),
      db.ndEntry.count({ where }),
    ]);
    const files = await filesOf(
      db,
      ND_ENTITY.ENTRY,
      rows.map((r) => r.id),
    );
    return paged(
      rows.map((r) => toEntryDto(r, files.get(r.id) ?? [])),
      total,
      q,
    );
  },

  /** Counts per test status (for the cards above the list). */
  async counts(db: AppDb, actor: CurrentUser): Promise<Record<NdTestStatus | "ALL", number>> {
    const own = await ownSites(db, actor);
    const groups = await db.ndEntry.groupBy({ by: ["testStatus"], where: siteFilter(own), _count: true });
    const out = { ALL: 0, WAITING: 0, OK: 0, NOT_OK: 0, ESCALATED: 0 } as Record<NdTestStatus | "ALL", number>;
    for (const g of groups) {
      out[g.testStatus as NdTestStatus] = g._count;
      out.ALL += g._count;
    }
    return out;
  },

  async getEntry(db: AppDb, actor: CurrentUser, id: string): Promise<NdEntryDto> {
    const own = await ownSites(db, actor);
    const r = await db.ndEntry.findFirst({ where: { id, ...siteFilter(own) } });
    if (!r) throw new NotFoundError("Entry", id);
    const files = await filesOf(db, ND_ENTITY.ENTRY, [id]);
    return toEntryDto(r, files.get(id) ?? []);
  },

  /**
   * A gate asks for a vehicle test: the vehicle, the plant, the Bilty photo and a second file. The test starts at
   * once, and the entry and the bot's answer also appear in the plant's chat.
   */
  async createEntry(
    db: AppDb,
    actor: CurrentUser,
    input: CreateNdEntryInput,
    files: Partial<Record<NdEntrySlot, File>>,
  ): Promise<{ id: string }> {
    const companyId = companyOf(actor);
    const site = await siteOrThrow(db, actor, input.site);
    if (!files.BILTY) throw new BadRequestError("Add the Bilty photo.", { bilty: ["Add the Bilty photo."] });
    const vehicle = await ndSource.vehicle(input.vehicleNo);
    if (vehicle && vehicle.site !== site) {
      const message = `${vehicle.vehicleNo} belongs to another plant.`;
      throw new BadRequestError(message, { vehicleNo: [message] });
    }
    const entry = await db.ndEntry.create({
      data: {
        companyId,
        site,
        vehicleNo: vehicle?.vehicleNo ?? input.vehicleNo.toUpperCase(),
        transporter: vehicle?.transporter ?? null,
        deviceId: vehicle?.deviceId ?? null,
        note: nullIfEmpty(input.note),
      },
    });
    const bilty = await attach(db, companyId, ND_ENTITY.ENTRY, entry.id, files.BILTY, "BILTY");
    if (files.OTHER) await attach(db, companyId, ND_ENTITY.ENTRY, entry.id, files.OTHER, "OTHER");
    // The request shows in the chat like a gate message, with the Bilty photo.
    const msg = await db.ndMessage.create({
      data: {
        companyId,
        site,
        authorKind: authorKindOf(actor),
        authorName: actor.fullName,
        body: `${entry.vehicleNo} alerts${input.note ? ` · ${input.note}` : ""}`,
        entryId: entry.id,
      },
    });
    await copyFile(db, bilty.id, ND_ENTITY.MESSAGE, msg.id, "BILTY");
    await test(db, companyId, entry);
    return { id: entry.id };
  },

  /** "Check again" after the site fixed the problem. */
  async retest(db: AppDb, actor: CurrentUser, id: string): Promise<{ id: string; status: NdTestStatus }> {
    const companyId = companyOf(actor);
    const own = await ownSites(db, actor);
    const entry = await db.ndEntry.findFirst({ where: { id, ...siteFilter(own) } });
    if (!entry) throw new NotFoundError("Entry", id);
    if (entry.testStatus === "OK") throw new BadRequestError("This vehicle already passed the test.");
    const outcome = await test(db, companyId, entry);
    return { id, status: outcome.status };
  },

  /** What the bot is busy with in this plant's chat now, or null ("Testing JZ-8115"). */
  botStatus(actor: CurrentUser, site: string): { label: string } | null {
    const b = actor.companyId ? botBusy.get(`${actor.companyId}:${site}`) : undefined;
    return b && b.until > Date.now() ? { label: b.label } : null;
  },

  /**
   * The latest messages of a plant's chat (oldest first), or only those after `after` (an ISO time). Deleted messages
   * stay in the list as "This message was deleted": without text and file, except for Admin.
   */
  async messages(db: AppDb, actor: CurrentUser, site: string, after?: string): Promise<NdMessageDto[]> {
    await siteOrThrow(db, actor, site);
    const since = after ? new Date(after) : null;
    const rows = await db.ndMessage.findMany({
      where: {
        site,
        deletedAt: undefined,
        ...(since && !Number.isNaN(since.getTime()) ? { createdAt: { gt: since } } : {}),
      },
      orderBy: { createdAt: "desc" },
      take: 200,
    });
    rows.reverse();
    const ids = rows.map((r) => r.id);
    const replyIds = [...new Set(rows.map((r) => r.replyToId).filter((id): id is string => !!id))];
    const [files, reads, replies, replyFiles] = await Promise.all([
      filesOf(db, ND_ENTITY.MESSAGE, ids),
      readCounts(db, ids),
      replyIds.length
        ? db.ndMessage.findMany({
            where: { id: { in: replyIds }, site, deletedAt: undefined },
            select: { id: true, authorName: true, body: true, deletedAt: true },
          })
        : Promise.resolve([]),
      filesOf(db, ND_ENTITY.MESSAGE, replyIds),
    ]);
    const admin = actor.role === "ADMIN";
    const replyOf = new Map(replies.map((r) => [r.id, r]));
    return rows.map((r) => {
      const deleted = !!r.deletedAt;
      const hide = deleted && !admin;
      const rep = r.replyToId ? replyOf.get(r.replyToId) : undefined;
      const repHidden = !!rep?.deletedAt && !admin;
      return {
        id: r.id,
        site: r.site,
        authorKind: r.authorKind as NdAuthorKind,
        authorName: r.authorName,
        body: hide ? "" : r.body,
        entryId: r.entryId,
        createdAt: r.createdAt.toISOString(),
        file: hide ? null : (files.get(r.id)?.[0] ?? null),
        mine: ownMessage(actor, r),
        replyTo:
          rep && !hide
            ? {
                id: rep.id,
                authorName: rep.authorName,
                body: repHidden ? "" : rep.body.slice(0, 200),
                fileKind: repHidden ? null : (replyFiles.get(rep.id)?.[0]?.kind ?? null),
                fileId: repHidden ? null : (replyFiles.get(rep.id)?.[0]?.id ?? null),
                deleted: !!rep.deletedAt,
              }
            : null,
        deleted,
        deletedByName: r.deletedByName,
        readCount: reads.get(r.id) ?? 0,
      };
    });
  },

  /** For a chat already on screen: which of the latest messages were deleted since, and how many have read each. */
  async messageStates(db: AppDb, actor: CurrentUser, site: string): Promise<NdMessageState[]> {
    await siteOrThrow(db, actor, site);
    const rows = await db.ndMessage.findMany({
      where: { site, deletedAt: undefined },
      orderBy: { createdAt: "desc" },
      take: 200,
      select: { id: true, deletedAt: true, deletedByName: true },
    });
    const reads = await readCounts(
      db,
      rows.map((r) => r.id),
    );
    return rows.map((r) => ({
      id: r.id,
      deleted: !!r.deletedAt,
      deletedByName: r.deletedByName,
      readCount: reads.get(r.id) ?? 0,
    }));
  },

  /** The user has seen these messages on screen (their own are skipped). Reading twice keeps the first time. */
  async markRead(db: AppDb, actor: CurrentUser, site: string, ids: string[]): Promise<{ marked: number }> {
    const companyId = companyOf(actor);
    await siteOrThrow(db, actor, site);
    if (ids.length === 0) return { marked: 0 };
    const rows = await db.ndMessage.findMany({
      where: { id: { in: ids }, site },
      select: { id: true, createdById: true, authorKind: true },
    });
    const others = rows.filter((m) => !ownMessage(actor, m));
    if (others.length === 0) return { marked: 0 };
    const res = await db.ndMessageRead.createMany({
      data: others.map((m) => ({ companyId, messageId: m.id, userId: actor.id, userName: actor.fullName })),
      skipDuplicates: true,
    });
    return { marked: res.count };
  },

  /** Info: who read a message and when. The office sees it on every message, gate staff on their own. */
  async messageInfo(db: AppDb, actor: CurrentUser, id: string): Promise<NdMessageInfo> {
    const own = await ownSites(db, actor);
    const msg = await db.ndMessage.findFirst({ where: { id, deletedAt: undefined, ...siteFilter(own) } });
    if (!msg) throw new NotFoundError("Message", id);
    if (actor.role === "GATE_STAFF" && !ownMessage(actor, msg))
      throw new ForbiddenError("You can see Info only on your own messages.");
    const reads = await db.ndMessageRead.findMany({ where: { messageId: id }, orderBy: { readAt: "asc" } });
    return {
      id,
      authorName: msg.authorName,
      createdAt: msg.createdAt.toISOString(),
      readBy: reads.map((r) => ({ name: r.userName, readAt: r.readAt.toISOString() })),
      deleted: msg.deletedAt ? { by: msg.deletedByName, at: msg.deletedAt.toISOString() } : null,
    };
  },

  /**
   * Delete for everyone: your own message within ND_DELETE_MINUTES, or any message by an Admin. Bot messages stay.
   * The text and file are kept for Admin; everyone else sees "This message was deleted".
   */
  async deleteMessage(db: AppDb, actor: CurrentUser, id: string): Promise<{ id: string }> {
    const own = await ownSites(db, actor);
    const msg = await db.ndMessage.findFirst({ where: { id, ...siteFilter(own) } });
    if (!msg) throw new NotFoundError("Message", id);
    if (msg.authorKind === "BOT") throw new BadRequestError("Bot messages can't be deleted.");
    if (actor.role !== "ADMIN") {
      if (!ownMessage(actor, msg)) throw new ForbiddenError("You can delete only your own messages.");
      if (Date.now() - msg.createdAt.getTime() > ND_DELETE_MINUTES * 60_000)
        throw new BadRequestError(
          `You can delete a message only in the first ${ND_DELETE_MINUTES} minutes. Ask an admin.`,
        );
    }
    await db.ndMessage.update({ where: { id }, data: { deletedAt: new Date(), deletedByName: actor.fullName } });
    return { id };
  },

  /** The number of messages per plant in the last day (for the plant list of the chat). */
  async recentCounts(db: AppDb, actor: CurrentUser): Promise<Record<string, number>> {
    const own = await ownSites(db, actor);
    const groups = await db.ndMessage.groupBy({
      by: ["site"],
      where: { createdAt: { gt: new Date(Date.now() - 24 * 60 * 60_000) }, ...siteFilter(own) },
      _count: true,
    });
    return Object.fromEntries(groups.map((g) => [g.site, g._count]));
  },

  /**
   * Sends a chat message (text and/or one file: photo, voice note or document). A gate message that names a vehicle
   * starts its test; "check again" / "dobara" tests the vehicle again. The bot answers in the same chat.
   */
  async sendMessage(db: AppDb, actor: CurrentUser, input: NdMessageInput, file?: File): Promise<{ id: string }> {
    const companyId = companyOf(actor);
    const site = await siteOrThrow(db, actor, input.site);
    const body = input.body.trim();
    if (!body && !file) throw new BadRequestError("Write a message or add a file.", { body: ["Write a message."] });
    if (
      input.replyToId &&
      !(await db.ndMessage.findFirst({ where: { id: input.replyToId, site }, select: { id: true } }))
    )
      throw new BadRequestError("The message you are replying to was deleted.");
    const msg = await db.ndMessage.create({
      data: {
        companyId,
        site,
        authorKind: authorKindOf(actor),
        authorName: actor.fullName,
        body,
        replyToId: input.replyToId || null,
      },
    });
    const saved = file ? await attach(db, companyId, ND_ENTITY.MESSAGE, msg.id, file) : null;
    const fromGate = actor.role === "GATE_STAFF";
    if (file && saved?.kind === "PHOTO") {
      // A photo is read first (a few seconds), after the message is sent: an iVehicle screenshot starts its test.
      const image = Buffer.from(await file.arrayBuffer());
      // Marked before the answer goes back, so the sender's next look at the chat already shows the bot working.
      const done = botWorking(companyId, site, "Reading the photo");
      await later(async () => {
        try {
          await this.photoAnswer(db, companyId, site, image, msg.id, saved, body, fromGate);
        } finally {
          done();
        }
      });
    } else if (fromGate && body) await this.botAnswer(db, companyId, site, body, msg.id, saved);
    return { id: msg.id };
  },

  /**
   * The bot reads a photo sent in the chat. A screenshot of the iVehicle main screen (from anyone) starts that
   * vehicle's test: the four ticks must be green, the vehicle is found on DriveSense by its plate or COR code, then
   * the DSM check runs. Any other photo: a gate message with a vehicle number is a test request with its Bilty photo.
   */
  async photoAnswer(
    db: AppDb,
    companyId: string,
    site: string,
    image: Buffer,
    messageId: string,
    file: { id: string; kind: string },
    body: string,
    fromGate: boolean,
  ) {
    const read = await readIVehicleScreen(image).catch((err): IVehicleRead => {
      logger.warn({ err }, "nd.ivehicle.read_failed");
      return { isIVehicle: false };
    });
    if (!read.isIVehicle) {
      if (fromGate && body) await this.botAnswer(db, companyId, site, body, messageId, file);
      return;
    }
    const names = [...new Set([read.plate, read.corCode].filter((n): n is string => !!n))];
    // The bot is testing this vehicle (until its answer is posted, or it says why it cannot).
    const doneTesting = names.length ? botWorking(companyId, site, `Testing ${names[0]}`) : () => undefined;
    try {
      if (!names.length) {
        await botSays(
          db,
          companyId,
          site,
          "iVehicle screenshot · Not read ✖\nThe licence plate and the Equipment No could not be read.\n\nSend a clear screenshot of the iVehicle main screen (the Data tab).",
        );
        return;
      }
      // A new screenshot of this vehicle replaces any automatic look-up still waiting.
      cancelAutoCheck(lookupKey(companyId, site, names));
      const found = await findOnScreen(read, names);
      if (!found || "problem" in found) {
        const config = await testConfig(db);
        const retry = config.autoRetries > 0;
        const again = `I will look again by myself every ${config.autoRetrySeconds} seconds, up to ${plural(config.autoRetries, "time")}.`;
        await botSays(
          db,
          companyId,
          site,
          (found
            ? [`${names.join(" / ")} · Not found ✖`, ...found.problem, ...(retry ? ["", again] : [])]
            : [
                `${names.join(" / ")}: DriveSense could not be reached, so the vehicle was not tested.`,
                retry ? again : "Send the screenshot again in a minute.",
              ]
          ).join("\n"),
        );
        if (retry) scheduleLookup({ db, companyId, site, read, names, messageId, file }, 1, config.autoRetrySeconds);
        return;
      }
      await startScreenTest({ db, companyId, site, read, names, messageId, file }, found);
    } finally {
      doneTesting();
    }
  },

  /** The bot reads a gate message. */
  async botAnswer(
    db: AppDb,
    companyId: string,
    site: string,
    body: string,
    messageId: string,
    file: { id: string; kind: string } | null,
  ) {
    const vehicles = await ndSource.vehicles(site);
    const named = vehicleInText(body, vehicles);
    if (asksRetest(body)) {
      const entry = await db.ndEntry.findFirst({
        where: {
          site,
          ...(named ? { vehicleNo: named.vehicleNo } : { testStatus: { in: ["NOT_OK", "ESCALATED"] } }),
        },
        orderBy: { createdAt: "desc" },
      });
      if (!entry) {
        await botSays(
          db,
          companyId,
          site,
          'Which vehicle? Send the vehicle number with "check again", for example "GLTE-512 check again".',
        );
        return;
      }
      await db.ndMessage.update({ where: { id: messageId }, data: { entryId: entry.id } });
      if (entry.testStatus === "OK") {
        await botSays(db, companyId, site, `${entry.vehicleNo} already passed: Testing OK ✔`, entry.id);
        return;
      }
      await test(db, companyId, entry);
      return;
    }
    if (!named) return;
    // A new test request from the chat: the photo sent with it is the Bilty photo.
    const entry = await db.ndEntry.create({
      data: {
        companyId,
        site,
        vehicleNo: named.vehicleNo,
        transporter: named.transporter,
        deviceId: named.deviceId,
        note: "Asked in the ND chat",
      },
    });
    await db.ndMessage.update({ where: { id: messageId }, data: { entryId: entry.id } });
    if (file?.kind === "PHOTO") await copyFile(db, file.id, ND_ENTITY.ENTRY, entry.id, "BILTY");
    await test(db, companyId, entry);
  },

  /** May this user open an ND file? (gate staff: only files of their own plant). */
  async canOpenFile(db: AppDb, actor: CurrentUser, meta: { entityType: string; entityId: string }): Promise<boolean> {
    const own = await ownSites(db, actor).catch((): string[] => []);
    const site =
      meta.entityType === ND_ENTITY.ENTRY
        ? (await db.ndEntry.findFirst({ where: { id: meta.entityId }, select: { site: true } }))?.site
        : await db.ndMessage
            .findFirst({ where: { id: meta.entityId, deletedAt: undefined }, select: { site: true, deletedAt: true } })
            .then((m) => (m?.deletedAt && actor.role !== "ADMIN" ? undefined : m?.site));
    if (!site) return false;
    return own === null || own.includes(site);
  },
};

export { vehicleKey };
