import "server-only";
import type { z } from "zod";
import type { CurrentUser } from "@/lib/auth";
import { createDb, systemDb, tenantContext, type AppDb } from "@/lib/db";
import { fleetTypeOf } from "@/lib/ds/fleet-types";
import { NotFoundError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { isPaused } from "@/lib/paused";
import { deleteStoredFile, readStoredFile, saveFile } from "@/lib/storage";
import { hetuAccounts } from "@/modules/ds/integrations/hetu-sql";
import { pkTimeAgo, vehicleKey } from "@/modules/nd/nd.source";
import type { Shot } from "./camera.rules";
import { firstLiveFrame, videoSources } from "./camera.service";
import { admsShots, filesBase, loadShot } from "./camera.source";
import { compareDrivers, facesReady } from "./face";
import { countDrives, drivesOf, NOW_MIN, REST_MIN, shiftOf, spread, type FaceAnswer, type shiftReviewSchema } from "./shift.rules";
import { admsSpeeds } from "./shift.source";
import { following, vehiclesOf, type TowerFilter } from "./tower.service";

/**
 * The driver shift bot, for the Primary vehicles of every client. It reads how long each vehicle drove from its positions,
 * and compares the pictures of the driver camera before and after each stop, to see if another driver took over. It keeps
 * no names and no face data, only "the same person or not", and a person can correct every answer. The comparison runs
 * inside this server (face.ts), and the pictures are encrypted on the disk.
 */

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
/** A vehicle that is new here starts this far back. */
const FIRST_MS = 30 * HOUR;
const LONGEST_MS = 7 * DAY;
/** Positions that arrive late are still counted this long. */
const AGAIN_MS = 3 * HOUR;
/** Pictures arrive a little after the driving. After this long without one the bot goes on. */
const WAIT_MS = 30 * MIN;
/** The pictures are there but the file server does not give them: probably away, so the bot waits longer for it. */
const SERVER_MS = 12 * HOUR;
const ROUND_MS = 8 * MIN;
const MAX_FAILS = 3;
const AT_ONCE = 6;
/** Pictures are of faces, so they go as soon as nobody needs them for a check. */
export const PICTURE_DAYS = 14;
export const ROW_DAYS = 90;
/** The driver camera: 65 on the pictures of the alerts, 2 on the live video. */
const DRIVER_CHANNELS = [2, 65];
const LIVE_CHANNEL = 2;
const pkDate = (s: string) => new Date(`${s.replace(" ", "T")}+05:00`);

type Look = (now: Buffer, before: Buffer | null) => Promise<FaceAnswer>;
export type ShiftDeps = {
  speeds: typeof admsSpeeds;
  shots: (since: string) => Promise<Map<string, Shot[]>>;
  load: (s: Shot) => Promise<Buffer | null>;
  live: (plate: string, client: Customer) => Promise<Buffer | null>;
  look: Look;
};
const REAL: ShiftDeps = {
  speeds: admsSpeeds,
  shots: (since) => admsShots(since, 200),
  load: loadShot,
  live: async (plate, client) => (await isPaused("bot-live")) ? null : firstLiveFrame(plate, LIVE_CHANNEL, videoSources(client)),
  look: compareDrivers,
};

/** What the bot needs and does not have yet, in words for the page. */
export function shiftMissing(): { times: boolean; faces: string[] } {
  return {
    times: !hetuAccounts().length,
    faces: [...(facesReady() ? [] : ["the face model files on this server"]), ...(filesBase() ? [] : ["the address of the alert pictures or the Hetu API"])],
  };
}

type Customer = { id: string; legacyId: string | null };
const isPrimary = (v: { fleet: string | null; customer: Customer }) => !!v.fleet && fleetTypeOf(v.customer.legacyId ?? v.customer.id, v.fleet) === "Primary";

/** `shared`: the plate stands at more than one client. Pictures come by plate, so nobody knows whose driver they show. */
type Vehicle = { id: string; plate: string; companyId: string; customer: Customer; readTo: Date | null; shared: boolean };
async function primaryVehicles(onlyCompany?: string): Promise<Vehicle[]> {
  const companies = await systemDb("driver shifts of Primary vehicles").company.findMany({ where: { id: onlyCompany, isActive: true, deletedAt: null }, select: { id: true } });
  const out: Vehicle[] = [];
  const clients = new Map<string, Set<string>>();
  for (const { id: companyId } of companies) {
    const rows = await createDb(tenantContext(companyId, null)).vehicle.findMany({
      where: following(companyId),
      select: { id: true, plate: true, fleet: true, customer: { select: { id: true, legacyId: true } }, tower: { select: { shiftReadTo: true, outAt: true } } },
      orderBy: { id: "asc" },
    });
    for (const v of rows) {
      const key = vehicleKey(v.plate);
      if (!key) continue;
      clients.set(key, (clients.get(key) ?? new Set()).add(v.customer.id));
      if (v.tower && !v.tower.outAt && isPrimary(v)) out.push({ id: v.id, plate: v.plate, companyId, customer: v.customer, readTo: v.tower.shiftReadTo, shared: false });
    }
  }
  for (const v of out) v.shared = clients.get(vehicleKey(v.plate))!.size > 1;
  return out;
}

/** Reads the driving since last time. The last hours are read again, from the start of the stretch that was going on then. */
async function readDriving(vehicles: Vehicle[], now: Date, deps: ShiftDeps) {
  const asks = new Map<string, Date>();
  const from = new Map<string, Date>();
  for (const v of vehicles) {
    let since = new Date(now.getTime() - FIRST_MS);
    if (v.readTo) {
      since = new Date(Math.max(v.readTo.getTime() - AGAIN_MS, now.getTime() - LONGEST_MS));
      const open = await createDb(tenantContext(v.companyId, null)).driveStretch.findFirst({
        where: { vehicleId: v.id, startAt: { lte: since }, endAt: { gte: since } },
        orderBy: { startAt: "desc" },
        select: { startAt: true },
      });
      if (open) since = open.startAt;
    }
    from.set(v.id, since);
    const key = vehicleKey(v.plate);
    const had = asks.get(key);
    if (!had || since < had) asks.set(key, since);
  }
  const { points } = await deps.speeds([...asks].map(([key, since]) => ({ key, since })), now);
  for (const v of vehicles) {
    const list = points.get(vehicleKey(v.plate));
    if (!list) continue;
    const since = from.get(v.id)!;
    await saveDriving(v, since, drivesOf(list.filter((p) => p.at >= since)), now);
  }
}

async function saveDriving(v: Vehicle, since: Date, drives: ReturnType<typeof drivesOf>, now: Date) {
  const db = createDb(tenantContext(v.companyId, null));
  const gone = await db.$withTx(async () => {
    const had = new Map((await db.driveStretch.findMany({ where: { vehicleId: v.id, startAt: { gte: since } } })).map((d) => [d.startAt.getTime(), d]));
    const stale: string[] = [];
    for (const d of drives) {
      const old = had.get(d.startAt.getTime());
      had.delete(d.startAt.getTime());
      if (!old) await db.driveStretch.create({ data: { companyId: v.companyId, vehicleId: v.id, ...d } });
      else if (old.endAt.getTime() !== d.endAt.getTime()) {
        // Positions that came late showed a stop, and the picture is from after it: it belongs to another drive now.
        const wrong = !!old.picture && d.endAt < old.endAt && !!old.pictureAt && old.pictureAt > d.endAt;
        if (wrong) stale.push(old.picture!);
        await db.driveStretch.update({
          where: { id: old.id },
          data: {
            endAt: d.endAt,
            minutes: d.minutes,
            ...(wrong && { picture: null, pictureAt: null, source: null, people: null }),
            // One without a picture gets a new chance.
            ...((wrong || !old.picture) && !old.reviewedAt && { change: null, checkedAt: null, note: null }),
          },
        });
      }
    }
    const rest = [...had.values()];
    if (rest.length) await db.driveStretch.deleteMany({ where: { id: { in: rest.map((d) => d.id) } } });
    await db.towerVehicle.updateMany({ where: { vehicleId: v.id }, data: { shiftReadTo: now } });
    return [...stale, ...rest.flatMap((d) => d.picture ?? [])];
  });
  for (const file of gone) await deleteStoredFile(file);
}

const WEIGHT = { UNSURE: 0, CHANGED: 1, SAME: 2 };
type Clear = { picture: Buffer; at: Date; source: "ALERT" | "LIVE"; answer: FaceAnswer };

/** Looks at the stretches of one vehicle in the order they were driven, because each is compared with the one before it. */
async function lookAt(v: Vehicle, shots: Shot[], now: Date, deps: ShiftDeps, goOn: () => boolean, answered: (ok: boolean) => void): Promise<number> {
  const db = createDb(tenantContext(v.companyId, null));
  const list = await db.driveStretch.findMany({ where: { vehicleId: v.id, endAt: { gte: new Date(now.getTime() - 2 * DAY) } }, orderBy: { startAt: "asc" } });
  let clear: string | null = null;
  let before: Date | null = null;
  let done = 0;
  for (const d of list) {
    if (before && d.startAt.getTime() - before.getTime() >= REST_MIN * MIN) clear = null;
    before = d.endAt;
    if (d.checkedAt) {
      clear = d.picture ?? clear;
      continue;
    }
    if (!goOn()) break;
    const earlier = clear ? await readStoredFile(clear).catch(() => null) : null;
    let best: Clear | null = null;
    let failed = false;
    let opened = 0;
    const look = async (picture: Buffer | null, at: Date, source: Clear["source"]) => {
      if (!picture) return;
      opened++;
      try {
        const answer = await deps.look(picture, earlier);
        answered(true);
        // Two pictures that match prove more than two that do not: light and angle can hide the same face.
        if (answer.face && (!best || WEIGHT[answer.change] > WEIGHT[best.answer.change])) best = { picture, at, source, answer };
      } catch (err) {
        failed = true;
        answered(false);
        logger.warn({ err: String(err) }, "shift.look_failed");
      }
    };
    const enough = () => failed || !!(best && (!earlier || best.answer.change === "SAME"));
    const inside = shots.filter((s) => pkDate(s.at) >= d.startAt && pkDate(s.at) <= d.endAt);
    for (const s of spread(inside)) if (!enough()) await look(await deps.load(s), pkDate(s.at), "ALERT");
    // A live picture costs SIM data: only while it drives, when no alert gave a face, and at most once an hour.
    const driving = now.getTime() - d.endAt.getTime() <= NOW_MIN * MIN;
    const live = !v.shared && !best && !failed && driving && (!d.triedAt || now.getTime() - d.triedAt.getTime() >= HOUR);
    if (live) await look(await deps.live(v.plate, v.customer).catch(() => null), now, "LIVE");

    // Set inside `look`, which TypeScript does not follow.
    const found = best as Clear | null;
    if (found) {
      const file = await saveFile(v.companyId, new File([new Uint8Array(found.picture)], "driver.jpg", { type: "image/jpeg" }), { compress: false, encrypt: true });
      // Not over the answer of a person who was faster.
      const saved = await db.driveStretch.updateMany({
        where: { id: d.id, checkedAt: null },
        data: { picture: file.key, pictureAt: found.at, source: found.source, people: found.answer.people, change: earlier ? found.answer.change : null, note: null, checkedAt: now },
      });
      if (!saved.count) {
        await deleteStoredFile(file.key);
        break;
      }
      clear = file.key;
      done++;
    } else if (failed || now.getTime() - d.endAt.getTime() <= (inside.length && !opened ? SERVER_MS : WAIT_MS)) {
      if (live) await db.driveStretch.updateMany({ where: { id: d.id }, data: { triedAt: now } });
      break;
    } else {
      const note = v.shared ? "This plate is at more than one client, so no picture is taken." : opened ? "No clear face in the pictures." : inside.length ? "The pictures could not be opened." : "The driver camera sent no picture.";
      await db.driveStretch.updateMany({ where: { id: d.id, checkedAt: null }, data: { change: "UNSURE", note, checkedAt: now } });
    }
  }
  return done;
}

async function cleanUp(now: Date, onlyCompany?: string) {
  const db = systemDb("old driver pictures");
  const old = await db.driveStretch.findMany({
    where: { companyId: onlyCompany, picture: { not: null }, endAt: { lt: new Date(now.getTime() - PICTURE_DAYS * DAY) } },
    select: { id: true, picture: true },
    take: 500,
  });
  for (const d of old) {
    await deleteStoredFile(d.picture!);
    await db.driveStretch.update({ where: { id: d.id }, data: { picture: null } });
  }
  await db.driveStretch.deleteMany({ where: { companyId: onlyCompany, picture: null, endAt: { lt: new Date(now.getTime() - ROW_DAYS * DAY) } } });
}

/** One round of the bot (worker). Returns how many pictures it judged. */
export async function runShiftBot(now = new Date(), deps: ShiftDeps = REAL, onlyCompany?: string): Promise<number> {
  await cleanUp(now, onlyCompany);
  const missing = shiftMissing();
  if (deps === REAL && missing.times) return 0;
  const vehicles = await primaryVehicles(onlyCompany);
  if (!vehicles.length) return 0;
  await readDriving(vehicles, now, deps);
  if (deps === REAL && missing.faces.length) return 0;

  const waiting = await systemDb("driver pictures to compare").driveStretch.findMany({
    where: { vehicleId: { in: vehicles.map((v) => v.id) }, checkedAt: null, endAt: { gte: new Date(now.getTime() - 2 * DAY) } },
    select: { vehicleId: true, startAt: true },
  });
  if (!waiting.length) return 0;
  const first = Math.min(...waiting.map((w) => w.startAt.getTime()));
  const shots = await deps.shots(pkTimeAgo(Math.ceil((Date.now() - first) / MIN) + 1));
  const ids = new Set(waiting.map((w) => w.vehicleId));
  const todo = vehicles.filter((v) => ids.has(v.id));
  const end = Date.now() + ROUND_MS;
  let fails = 0;
  let done = 0;
  let next = 0;
  const goOn = () => Date.now() <= end && fails < MAX_FAILS;
  await Promise.all(
    Array.from({ length: AT_ONCE }, async () => {
      while (next < todo.length && goOn()) {
        const v = todo[next++];
        const mine = (v.shared ? [] : (shots.get(vehicleKey(v.plate)) ?? [])).filter((s) => !s.video && DRIVER_CHANNELS.includes(s.channel)).sort((a, b) => a.at.localeCompare(b.at));
        done += await lookAt(v, mine, now, deps, goOn, (ok) => (fails = ok ? 0 : fails + 1)).catch((err) => {
          logger.error({ err, vehicleId: v.id }, "shift.vehicle_failed");
          return 0;
        });
      }
    }),
  );
  logger.info({ vehicles: vehicles.length, waiting: todo.length, done }, "shift.round");
  return done;
}

export const shiftService = {
  /** The Primary vehicles of the view with their driving since `from`, the ones that need a person first. */
  async list(db: AppDb, user: CurrentUser, f: TowerFilter, from: Date, now = new Date()) {
    const vehicles = (
      await db.vehicle.findMany({
        where: { ...(await vehiclesOf(db, user, f)), fleet: { not: null } },
        select: {
          id: true,
          code: true,
          plate: true,
          fleet: true,
          transporter: true,
          customer: { select: { id: true, legacyId: true, name: true, shortName: true } },
          tower: { select: { shiftReadTo: true, outAt: true } },
          // Two days more, so that driving before the period counts too.
          driveStretches: { where: { endAt: { gte: new Date(from.getTime() - 2 * DAY) } }, orderBy: { startAt: "asc" } },
        },
      })
    ).filter((v) => isPrimary(v) && !v.tower?.outAt);
    const order = ["OVER", "CHECK", "SOON", "OK", "NONE"];
    return vehicles
      .map(({ driveStretches, ...v }) => {
        const drives = countDrives(driveStretches).filter((d) => d.endAt >= from);
        return { ...v, drives, shift: shiftOf(drives, now) };
      })
      .sort((a, b) => order.indexOf(a.shift.state) - order.indexOf(b.shift.state) || b.shift.most - a.shift.most || a.plate.localeCompare(b.plate));
  },

  /** A person says if another driver took over. The bot never changes that answer. */
  async review(db: AppDb, user: CurrentUser, input: z.infer<typeof shiftReviewSchema>) {
    const d = await db.driveStretch.findFirst({ where: { id: input.id } });
    if (!d) throw new NotFoundError("This drive");
    const now = new Date();
    await db.$withTx(async () => {
      await db.driveStretch.update({ where: { id: d.id }, data: { change: input.change, checkedAt: d.checkedAt ?? now, reviewedAt: now, reviewedByName: user.fullName } });
      await db.auditLog.create({
        data: { companyId: user.companyId, entityType: "DriveStretch", entityId: d.id, action: "UPDATE", before: { change: d.change }, after: { change: input.change }, userId: user.id },
      });
    });
  },

  async picture(db: AppDb, id: string): Promise<Buffer> {
    const d = await db.driveStretch.findFirst({ where: { id }, select: { picture: true } });
    if (!d?.picture) throw new NotFoundError("Picture");
    return readStoredFile(d.picture);
  },
};
export type ShiftRow = Awaited<ReturnType<typeof shiftService.list>>[number];