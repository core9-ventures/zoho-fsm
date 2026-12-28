import "server-only";
import type { CurrentUser } from "@/lib/auth";
import { createDb, systemDb, tenantContext, type AppDb } from "@/lib/db";
import { BadRequestError, ConflictError, NotFoundError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { dateOrNull } from "@/lib/validation";
import { NOT_REMOVED } from "@/modules/ds/vehicles/vehicles.rules";
import { ndSource, ndSourceIsLive } from "@/modules/nd/nd.data";
import { ND_SILENT_TYPES } from "@/modules/nd/nd.schema";
import { pkTimeAgo, vehicleKey } from "@/modules/nd/nd.source";
import {
  CAMERA_TYPE,
  CASE_STAGES,
  DRIVER_KEYS,
  FAULT_KEYS,
  faultsOf,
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
const FAULTS = new Set(FAULT_KEYS);

const companyOf = (user: CurrentUser) => {
  if (!user.companyId) throw new BadRequestError("Sign in to a company first.");
  return user.companyId;
};

/** The vehicles the tower follows: the register, without removed vehicles and deleted or inactive customers. */
const following = (companyId: string) => ({
  companyId,
  ...NOT_REMOVED,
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
    const [readings, alerts, faults] = await Promise.all([
      ndSource.deviceReadings(plates),
      ndSource.alertList(plates, ND_SILENT_TYPES, pkTimeAgo(hours * 60)).catch((err) => {
        logger.warn({ err, companyId }, "tower.alerts_not_read");
        return null;
      }),
      // Asked for apart: a fault of the device is no sign that its cameras work, so it never counts as an alert.
      ndSource.alertList(plates, FAULT_KEYS, pkTimeAgo(hours * 60)).catch((err) => {
        logger.warn({ err, companyId }, "tower.faults_not_read");
        return [];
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
    const faultsByKey = new Map<string, typeof faults>();
    for (const a of faults) {
      const key = vehicleKey(a.vehicleNo);
      if (FAULTS.has(a.alarmType)) faultsByKey.set(key, [...(faultsByKey.get(key) ?? []), a]);
    }
    const rows = batch.flatMap((v) =>
      [...(byKey.get(vehicleKey(v.plate)) ?? []).filter((a) => KEEP.has(a.alarmType)), ...(faultsByKey.get(vehicleKey(v.plate)) ?? [])]
        .map((a) => ({ companyId, vehicleId: v.id, alarmNo: a.alarmNo, type: a.alarmType, at: pkDate(a.at), location: a.location })),
    );
    if (rows.length) sum.alerts += (await db.towerAlert.createMany({ data: rows, skipDuplicates: true })).count;
    if (!alerts) sum.alertsFailed += batch.length;
  }
  logger.info({ companyId, ...sum }, "tower.read");
  return sum;
}

/** `keep`: which vehicles of that client belong to the view (tower.scope.ts). */
export type TowerFilter = { customerId?: string; search?: string; keep?: (v: { fleet: string | null; transporter: string | null }) => boolean };

/** The followed vehicles of a view, for the tables that only know the vehicle. */
async function vehiclesOf(db: AppDb, user: CurrentUser, f: TowerFilter) {
  const where = { ...following(companyOf(user)), ...(f.customerId && { customerId: f.customerId }) };
  if (!f.keep) return where;
  const all = await db.vehicle.findMany({ where, select: { id: true, fleet: true, transporter: true } });
  return { ...where, id: { in: all.filter(f.keep).map((v) => v.id) } };
}

/** Every followed vehicle with its state, and the camera blocks and device faults of the last 48 hours of readings. */
async function health(db: AppDb, user: CurrentUser, f: TowerFilter = {}) {
  const companyId = companyOf(user);
  const [vehicles, blocks] = await Promise.all([
    db.vehicle.findMany({
      where: { ...following(companyId), ...(f.customerId && { customerId: f.customerId }) },
      select: { ...vehicleSelect, tower: true },
      orderBy: { plate: "asc" },
    }),
    db.towerAlert.groupBy({
      by: ["vehicleId", "type"],
      where: { type: { in: [CAMERA_TYPE, ...FAULT_KEYS] }, status: { not: "FALSE" }, at: { gte: new Date(Date.now() - TOWER_HOURS * HOUR) } },
      _count: true,
      _max: { at: true },
    }),
  ]);
  const blocked = new Map(blocks.filter((b) => b.type === CAMERA_TYPE).map((b) => [b.vehicleId, b]));
  const broken = new Map<string, { type: string; count: number }[]>();
  for (const b of blocks)
    if (b.type !== CAMERA_TYPE) broken.set(b.vehicleId, [...(broken.get(b.vehicleId) ?? []), { type: b.type, count: b._count }]);
  const words = (f.search ?? "").trim().toLowerCase();
  return vehicles
    .filter((v) => vehicleKey(v.plate) && (!f.keep || f.keep(v)))
    .filter((v) => !words || [v.plate, v.transporter, v.fleet, v.customer.name, v.tower?.deviceId].some((x) => x?.toLowerCase().includes(words)))
    .map((v) => {
      const state: HealthState = healthOf(v.tower);
      const cam = state === "OUT" ? undefined : blocked.get(v.id);
      const faults = state === "OUT" ? [] : faultsOf(broken.get(v.id) ?? []);
      return { ...v, state, blocked: cam?._count ?? 0, blockedAt: cam?._max.at ?? null, faults };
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
  async alerts(db: AppDb, user: CurrentUser, f: TowerFilter & { types?: string[]; status?: string; take: number }) {
    const words = (f.search ?? "").trim();
    const where = {
      type: { in: f.types ?? SAFETY_KEYS },
      ...(f.status && { status: f.status }),
      at: { gte: new Date(Date.now() - SCORE_DAYS * 24 * HOUR) },
      vehicle: {
        ...(await vehiclesOf(db, user, f)),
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
    const out = new Map<string, { points: number; alerts: number; high: number; driver: number }>();
    for (const g of groups) {
      const p = out.get(g.vehicleId) ?? { points: 0, alerts: 0, high: 0, driver: 0 };
      p.points += pointsOf(g.type) * g._count;
      p.alerts += g._count;
      if (SAFETY_TYPES[g.type].severity === "HIGH") p.high += g._count;
      if (DRIVER_KEYS.includes(g.type)) p.driver += g._count;
      out.set(g.vehicleId, p);
    }
    return out;
  },

  /**
   * Driving alerts in numbers: all and high not reviewed over the last 30 days (as on the Safety page), the risk points
   * per vehicle, and per type and per Pakistan day over `days`, false ones left out. One query for all of it: there are
   * hundreds of thousands of alerts.
   */
  async alertCounts(db: AppDb, user: CurrentUser, days: string[], f: TowerFilter = {}) {
    const companyId = companyOf(user);
    const [vehicles, all] = await Promise.all([
      db.vehicle.findMany({ where: await vehiclesOf(db, user, f), select: { id: true } }),
      db.$rawInContext(
        (tx) => tx.$queryRaw<{ vehicleId: string; type: string; status: string; day: Date; count: number }[]>`
          SELECT "vehicleId", "type", "status", ("at" AT TIME ZONE 'Asia/Karachi')::date AS "day", count(*)::int AS "count"
          FROM "TowerAlert"
          WHERE "companyId" = ${companyId} AND "at" >= ${new Date(Date.now() - SCORE_DAYS * 24 * HOUR)}
          GROUP BY 1, 2, 3, 4`,
      ),
    ]);
    const followed = new Set(vehicles.map((v) => v.id));
    const perDay = new Map(days.map((d) => [d, 0]));
    const types = new Map<string, number>();
    const points = new Map<string, number>();
    const serious = new Map<string, { high: number; driver: number }>();
    let total = 0;
    let highNew = 0;
    for (const r of all) {
      const kind = SAFETY_TYPES[r.type];
      if (!kind || !followed.has(r.vehicleId)) continue;
      total += r.count;
      if (kind.severity === "HIGH" && r.status === "NEW") highNew += r.count;
      if (r.status === "FALSE") continue;
      points.set(r.vehicleId, (points.get(r.vehicleId) ?? 0) + pointsOf(r.type) * r.count);
      if (kind.severity === "HIGH") {
        const s = serious.get(r.vehicleId) ?? { high: 0, driver: 0 };
        s.high += r.count;
        if (DRIVER_KEYS.includes(r.type)) s.driver += r.count;
        serious.set(r.vehicleId, s);
      }
      const day = r.day.toISOString().slice(0, 10);
      if (!perDay.has(day)) continue;
      perDay.set(day, perDay.get(day)! + r.count);
      types.set(r.type, (types.get(r.type) ?? 0) + r.count);
    }
    return { types: [...types].map(([type, count]) => ({ type, count })), perDay: [...perDay.values()], total, highNew, points, serious };
  },

  cases: async (db: AppDb, user: CurrentUser, f: TowerFilter = {}) =>
    db.towerCase.findMany({
      where: { vehicle: await vehiclesOf(db, user, f) },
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
