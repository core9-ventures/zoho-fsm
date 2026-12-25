import "server-only";
import type { CurrentUser } from "@/lib/auth";
import { createDb, systemDb, tenantContext, type AppDb } from "@/lib/db";
import { BadRequestError, ConflictError, NotFoundError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { dateOrNull } from "@/lib/validation";
import { ndSource, ndSourceIsLive } from "@/modules/nd/nd.data";
import { ND_SILENT_TYPES } from "@/modules/nd/nd.schema";
import { pkTimeAgo, vehicleKey } from "@/modules/nd/nd.source";
import {
  CAMERA_TYPE,
  CASE_STAGES,
  healthOf,
  pointsOf,
  SAFETY_KEYS,
  SAFETY_TYPES,
  SCORE_DAYS,
  TOWER_HOURS,
  type HealthState,
} from "./tower.rules";
import type { z } from "zod";
import type { moveCaseSchema, openCaseSchema, outSchema, reviewSchema } from "./tower.rules";

/**
 * Control tower. The worker reads every vehicle of the register from DriveSense and Hetu once an hour and stores the
 * answer; the pages show what is stored. Nothing is ever written to DriveSense or Hetu.
 */

const HOUR = 3_600_000;
const BATCH = 100;
const pkDate = (s: string) => new Date(`${s.replace(" ", "T")}+05:00`);
const KEEP = new Set([...SAFETY_KEYS, CAMERA_TYPE]);

const companyOf = (user: CurrentUser) => {
  if (!user.companyId) throw new BadRequestError("Sign in to a company first.");
  return user.companyId;
};

/** The vehicles the tower follows: the register, without archived vehicles and deleted or inactive customers. */
const following = (companyId: string) => ({
  companyId,
  archived: false,
  deletedAt: null,
  plate: { not: "" },
  OR: [{ inRegister: true }, { created: true }],
  customer: { isActive: true, deletedAt: null },
});

const vehicleSelect = {
  id: true,
  code: true,
  plate: true,
  fleet: true,
  transporter: true,
  customerId: true,
  customer: { select: { name: true, shortName: true } },
} as const;

const log = (db: AppDb, user: CurrentUser, entityType: string, entityId: string, before: object, after: object) =>
  db.auditLog.create({
    data: { companyId: user.companyId, entityType, entityId, action: "UPDATE", before, after, userId: user.id },
  });

export type TowerRead = { vehicles: number; noAnswer: number; notFound: number; alerts: number; alertsFailed: number };

/** Reads every followed vehicle once. No answer is stored as an error and never as offline. */
async function read(db: AppDb, companyId: string): Promise<TowerRead> {
  const sum: TowerRead = { vehicles: 0, noAnswer: 0, notFound: 0, alerts: 0, alertsFailed: 0 };
  const all = (
    await db.vehicle.findMany({ where: following(companyId), select: { id: true, plate: true, tower: true }, orderBy: { id: "asc" } })
  ).filter((v) => vehicleKey(v.plate));
  sum.vehicles = all.length;

  for (let i = 0; i < all.length; i += BATCH) {
    const batch = all.slice(i, i + BATCH);
    const plates = [...new Set(batch.map((v) => v.plate.trim()))];
    const now = new Date();
    // From the oldest alert reading of this batch, with two hours over; at least 48 hours for a vehicle never read.
    const oldest = Math.min(...batch.map((v) => v.tower?.alertsReadAt?.getTime() ?? now.getTime() - TOWER_HOURS * HOUR));
    const hours = Math.min(7 * 24, Math.ceil((now.getTime() - oldest) / HOUR) + 2);
    const [readings, alerts] = await Promise.all([
      ndSource.deviceReadings(plates),
      ndSource.alertList(plates, ND_SILENT_TYPES, pkTimeAgo(hours * 60)).catch((err) => {
        logger.warn({ err, companyId }, "tower.alerts_not_read");
        return null;
      }),
    ]);
    const byKey = new Map<string, NonNullable<typeof alerts>>();
    for (const a of alerts ?? []) {
      const key = vehicleKey(a.vehicleNo);
      byKey.set(key, [...(byKey.get(key) ?? []), a]);
    }

    for (const v of batch) {
      const key = vehicleKey(v.plate);
      const x = readings.get(key) ?? { state: "failed" as const };
      const mine = byKey.get(key) ?? [];
      const newest = mine.reduce<Date | null>((a, b) => (!a || pkDate(b.at) > a ? pkDate(b.at) : a), v.tower?.lastAlertAt ?? null);
      const answered = x.state !== "failed";
      if (!answered) sum.noAnswer++;
      if (x.state === "not-found") sum.notFound++;
      const seen = x.state === "seen" ? x.at : (v.tower?.lastSeenAt ?? null);
      const data = {
        ...(answered && { found: x.state !== "not-found", checkedAt: now }),
        ...(answered && x.state !== "not-found" && { deviceId: x.deviceId ?? null }),
        ...(alerts && { alertsReadAt: now }),
        lastAlertAt: newest,
        // An alert also proves the vehicle is online.
        lastSeenAt: newest && (!seen || newest > seen) ? newest : seen,
        checkError: answered ? null : "DriveSense did not answer. The vehicle is tried again at the next reading.",
      };
      await db.towerVehicle.upsert({
        where: { vehicleId: v.id },
        create: { companyId, vehicleId: v.id, ...data },
        update: data,
      });
    }
    const rows = batch.flatMap((v) =>
      (byKey.get(vehicleKey(v.plate)) ?? [])
        .filter((a) => KEEP.has(a.alarmType))
        .map((a) => ({ companyId, vehicleId: v.id, alarmNo: a.alarmNo, type: a.alarmType, at: pkDate(a.at), location: a.location })),
    );
    if (rows.length) sum.alerts += (await db.towerAlert.createMany({ data: rows, skipDuplicates: true })).count;
    if (!alerts) sum.alertsFailed += batch.length;
  }
  logger.info({ companyId, ...sum }, "tower.read");
  return sum;
}

type Filter = { customerId?: string; search?: string };

/** Every followed vehicle with its state and the camera blocks of the last 48 hours of readings. */
async function health(db: AppDb, user: CurrentUser, f: Filter = {}) {
  const companyId = companyOf(user);
  const [vehicles, blocks] = await Promise.all([
    db.vehicle.findMany({
      where: { ...following(companyId), ...(f.customerId && { customerId: f.customerId }) },
      select: { ...vehicleSelect, tower: true },
      orderBy: { plate: "asc" },
    }),
    db.towerAlert.groupBy({
      by: ["vehicleId"],
      where: { type: CAMERA_TYPE, status: { not: "FALSE" }, at: { gte: new Date(Date.now() - TOWER_HOURS * HOUR) } },
      _count: true,
      _max: { at: true },
    }),
  ]);
  const blocked = new Map(blocks.map((b) => [b.vehicleId, b]));
  const words = (f.search ?? "").trim().toLowerCase();
  return vehicles
    .filter((v) => vehicleKey(v.plate))
    .filter((v) => !words || [v.plate, v.transporter, v.fleet, v.customer.name, v.tower?.deviceId].some((x) => x?.toLowerCase().includes(words)))
    .map((v) => {
      const state: HealthState = healthOf(v.tower);
      const cam = state === "OUT" ? undefined : blocked.get(v.id);
      return { ...v, state, blocked: cam?._count ?? 0, blockedAt: cam?._max.at ?? null };
    });
}
export type TowerVehicleRow = Awaited<ReturnType<typeof health>>[number];

async function followed(db: AppDb, user: CurrentUser, vehicleId: string) {
  const v = await db.vehicle.findFirst({ where: { ...following(companyOf(user)), id: vehicleId }, include: { tower: true } });
  if (!v) throw new NotFoundError("This vehicle is not in the register.");
  return v;
}

export const towerService = {
  read,
  health,

  customers: (db: AppDb, user: CurrentUser) =>
    db.customer.findMany({
      where: { vehicles: { some: following(companyOf(user)) } },
      select: { id: true, name: true, shortName: true },
      orderBy: { name: "asc" },
    }),

  /** Driving alerts, newest first, and how many match. */
  async alerts(db: AppDb, user: CurrentUser, f: Filter & { types?: string[]; status?: string; take: number }) {
    const words = (f.search ?? "").trim();
    const where = {
      type: { in: f.types ?? SAFETY_KEYS },
      ...(f.status && { status: f.status }),
      at: { gte: new Date(Date.now() - SCORE_DAYS * 24 * HOUR) },
      vehicle: {
        ...following(companyOf(user)),
        ...(f.customerId && { customerId: f.customerId }),
        ...(words && {
          AND: [
            {
              OR: [
                { plate: { contains: words, mode: "insensitive" as const } },
                { transporter: { contains: words, mode: "insensitive" as const } },
              ],
            },
          ],
        }),
      },
    };
    const [rows, total] = await Promise.all([
      db.towerAlert.findMany({ where, include: { vehicle: { select: vehicleSelect } }, orderBy: { at: "desc" }, take: f.take }),
      db.towerAlert.count({ where }),
    ]);
    return { rows, total };
  },

  /** Points of the last 30 days per vehicle, without false alerts. */
  async points(db: AppDb) {
    const groups = await db.towerAlert.groupBy({
      by: ["vehicleId", "type"],
      where: { type: { in: SAFETY_KEYS }, status: { not: "FALSE" }, at: { gte: new Date(Date.now() - SCORE_DAYS * 24 * HOUR) } },
      _count: true,
    });
    const out = new Map<string, { points: number; alerts: number; high: number }>();
    for (const g of groups) {
      const p = out.get(g.vehicleId) ?? { points: 0, alerts: 0, high: 0 };
      p.points += pointsOf(g.type) * g._count;
      p.alerts += g._count;
      if (SAFETY_TYPES[g.type].severity === "HIGH") p.high += g._count;
      out.set(g.vehicleId, p);
    }
    return out;
  },

  cases: (db: AppDb, user: CurrentUser, f: Filter = {}) =>
    db.towerCase.findMany({
      where: { vehicle: { ...following(companyOf(user)), ...(f.customerId && { customerId: f.customerId }) } },
      include: { vehicle: { select: vehicleSelect } },
      orderBy: [{ closedAt: { sort: "desc", nulls: "first" } }, { openedAt: "asc" }],
      take: 500,
    }),

  async review(db: AppDb, user: CurrentUser, input: z.infer<typeof reviewSchema>) {
    await db.$withTx(async () => {
      const a = await db.towerAlert.findFirst({ where: { id: input.id } });
      if (!a) throw new NotFoundError("This alert was not found.");
      await db.towerAlert.updateMany({
        where: { id: a.id },
        data: { status: input.status, reviewedAt: new Date(), reviewedByName: user.fullName },
      });
      await log(db, user, "TowerAlert", a.id, { status: a.status }, { status: input.status });
    });
  },

  async takeOut(db: AppDb, user: CurrentUser, input: z.infer<typeof outSchema>) {
    const v = await followed(db, user, input.vehicleId);
    const data = { outAt: v.tower?.outAt ?? new Date(), outReason: input.reason, outUntil: dateOrNull(input.until), outByName: user.fullName };
    await db.$withTx(async () => {
      await db.towerVehicle.upsert({
        where: { vehicleId: v.id },
        create: { companyId: v.companyId, vehicleId: v.id, ...data },
        update: data,
      });
      await log(db, user, "TowerVehicle", v.id, { outOfUse: !!v.tower?.outAt }, { outOfUse: true, reason: input.reason, until: input.until });
    });
  },

  async backInUse(db: AppDb, user: CurrentUser, vehicleId: string) {
    await db.$withTx(async () => {
      const done = await db.towerVehicle.updateMany({
        where: { vehicleId, outAt: { not: null } },
        data: { outAt: null, outReason: null, outUntil: null, outByName: null },
      });
      if (!done.count) throw new NotFoundError("This vehicle is already in use.");
      await log(db, user, "TowerVehicle", vehicleId, { outOfUse: true }, { outOfUse: false });
    });
  },

  async openCase(db: AppDb, user: CurrentUser, input: z.infer<typeof openCaseSchema>) {
    const v = await followed(db, user, input.vehicleId);
    // The database keeps one open case per vehicle, also when two people click together.
    const made = await db.towerCase.createMany({
      data: [{ companyId: v.companyId, vehicleId: v.id, note: input.note || null, byName: user.fullName }],
      skipDuplicates: true,
    });
    if (!made.count) throw new ConflictError("This vehicle already has an open follow-up.");
  },

  async moveCase(db: AppDb, user: CurrentUser, input: z.infer<typeof moveCaseSchema>) {
    const c = await db.towerCase.findFirst({ where: { id: input.id } });
    if (!c) throw new NotFoundError("This follow-up was not found.");
    if (c.closedAt) throw new BadRequestError("This follow-up is already closed.");
    if (CASE_STAGES.indexOf(input.stage) <= CASE_STAGES.indexOf(c.stage as (typeof CASE_STAGES)[number]))
      throw new BadRequestError("This follow-up is already past that step.");
    const closed = input.stage === "CLOSED";
    const done = await db.towerCase.updateMany({
      where: { id: c.id, stage: c.stage, closedAt: null },
      data: {
        stage: input.stage,
        byName: user.fullName,
        ...(input.note && { note: input.note }),
        ...(closed && { closedAt: new Date(), outcome: input.outcome }),
      },
    });
    if (!done.count) throw new ConflictError("Someone changed this follow-up a moment ago. Refresh the page.");
  },
};

/** The hourly reading of every company with vehicles (worker). Never runs on the dummy data. */
export async function readTower() {
  if (!ndSourceIsLive()) return;
  const rows = await systemDb("hourly control tower reading").vehicle.findMany({
    where: { archived: false, deletedAt: null, company: { isActive: true, deletedAt: null } },
    distinct: ["companyId"],
    select: { companyId: true },
  });
  for (const { companyId } of rows) {
    try {
      await read(createDb(tenantContext(companyId, null)), companyId);
    } catch (err) {
      logger.error({ err, companyId }, "tower.read_failed");
    }
  }
}
