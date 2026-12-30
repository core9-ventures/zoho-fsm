import "server-only";
import { Prisma } from "@prisma/client";
import type { CurrentUser } from "@/lib/auth";
import type { AppDb } from "@/lib/db";
import { todayIn } from "@/lib/tz";
import { vehiclesOf, type TowerFilter } from "./tower.service";
import {
  dayText, findingsOf, isSignal, KINDS, kindOf, priorityList, repeatList, rewardList, toDay, trendsOf,
  type Cell, type Kind, type Signal, type TrendVehicle,
} from "./trends.rules";

/** The trend analysis of one client: reads the stored counts per day and lets the rules (trends.rules.ts) do the rest. */

export const PERIODS = { "30d": { label: "30 days", days: 30 }, "3m": { label: "3 months", days: 91 }, "6m": { label: "6 months", days: 182 }, "12m": { label: "12 months", days: 365 } } as const;
export type PeriodKey = keyof typeof PERIODS;
export type GroupBy = "transporter" | "fleet";
export const NO_GROUP: Record<GroupBy, string> = { transporter: "No transporter", fleet: "No fleet" };
export type TrendQuery = { from: number; to: number; /** Left out: what more vehicles of this client have filled in. */ by?: GroupBy; /** One transporter or fleet. */ group?: string };

const LONGEST = 731;
/** The days to look at: chosen dates, or the period up to today. */
export function periodOf(p: string, from: string, to: string): { key: PeriodKey | null; from: number; to: number } {
  const today = toDay(todayIn("Asia/Karachi"));
  const day = (s: string) => (/^\d{4}-\d{2}-\d{2}$/.test(s) && Number.isFinite(toDay(s)) ? toDay(s) : null);
  const [a, b] = [day(from), day(to)];
  if (a !== null || b !== null) {
    const end = Math.min(b ?? today, today);
    const start = Math.min(a ?? end - 29, end);
    return { key: null, from: Math.max(start, end - LONGEST + 1), to: end };
  }
  const key = Object.hasOwn(PERIODS, p) ? (p as PeriodKey) : "6m";
  return { key, from: today - PERIODS[key].days + 1, to: today };
}

const dayOf = (d: Date | null | undefined) => (d ? toDay(d.toISOString().slice(0, 10)) : null);
const pkDay = (d: Date) => toDay(todayIn("Asia/Karachi", d));
const HOURS = Prisma.raw(`ARRAY[${Array.from({ length: 24 }, (_, i) => `sum("hours"[${i + 1}])::int`).join(", ")}]`);

type Counted = { id: string; month: string; type: string; n: number };

async function view(db: AppDb, user: CurrentUser, filter: TowerFilter, q: TrendQuery) {
  const where = await vehiclesOf(db, user, filter);
  const companyId = where.companyId;
  const all = await db.vehicle.findMany({
    where,
    select: { id: true, code: true, plate: true, fleet: true, transporter: true, installDate: true, tower: { select: { found: true, lastSeenAt: true, trendFrom: true, trendTo: true, trendReadAt: true } } },
    orderBy: { plate: "asc" },
  });
  const filled = (k: GroupBy) => all.filter((v) => v[k]?.trim()).length;
  const by: GroupBy = q.by ?? (filled("fleet") > filled("transporter") ? "fleet" : "transporter");
  const groupOf = (v: (typeof all)[number]) => v[by]?.trim() || NO_GROUP[by];
  const picked = q.group ? all.filter((v) => groupOf(v) === q.group) : all;
  const ids = picked.map((v) => v.id);
  const length = q.to - q.from + 1;
  const before = { from: q.from - length, to: q.from - 1 };

  /** Alerts per vehicle, month and type; the ones a person called false are taken off. */
  const cellsOf = async (from: number, to: number): Promise<Cell[]> => {
    const [counts, wrong] = await db.$rawInContext(async (tx) => [
      await tx.$queryRaw<Counted[]>`
        SELECT "vehicleId" AS "id", to_char("day", 'YYYY-MM') AS "month", "type", sum("count")::int AS "n"
        FROM "AlertDay"
        WHERE "companyId" = ${companyId} AND "vehicleId" = ANY(${ids}) AND "day" BETWEEN ${dayText(from)}::date AND ${dayText(to)}::date
        GROUP BY 1, 2, 3`,
      await tx.$queryRaw<Counted[]>`
        SELECT "vehicleId" AS "id", to_char("at" AT TIME ZONE 'Asia/Karachi', 'YYYY-MM') AS "month", "type", count(*)::int AS "n"
        FROM "TowerAlert"
        WHERE "companyId" = ${companyId} AND "status" = 'FALSE' AND "vehicleId" = ANY(${ids})
        AND ("at" AT TIME ZONE 'Asia/Karachi')::date BETWEEN ${dayText(from)}::date AND ${dayText(to)}::date
        GROUP BY 1, 2, 3`,
    ]);
    const off = new Map(wrong.map((w) => [`${w.id}|${w.month}|${w.type}`, w.n]));
    return counts.flatMap((c) => {
      const kind = kindOf(c.type);
      return kind ? [{ id: c.id, month: c.month, kind, n: Math.max(0, c.n - (off.get(`${c.id}|${c.month}|${c.type}`) ?? 0)) }] : [];
    });
  };

  const [cells, cellsBefore, facts, cases, reviews] = await Promise.all([
    cellsOf(q.from, q.to),
    cellsOf(before.from, before.to),
    db.$rawInContext(async (tx) => ({
      span: await tx.$queryRaw<{ id: string; first: Date; last: Date }[]>`
        SELECT "vehicleId" AS "id", min("day") AS "first", max("day") AS "last" FROM "AlertDay" WHERE "companyId" = ${companyId} AND "vehicleId" = ANY(${ids}) GROUP BY 1`,
      hours: await tx.$queryRaw<{ type: string; hours: number[] }[]>`
        SELECT "type", ${HOURS} AS "hours" FROM "AlertDay"
        WHERE "companyId" = ${companyId} AND "vehicleId" = ANY(${ids}) AND "day" BETWEEN ${dayText(q.from)}::date AND ${dayText(q.to)}::date
        GROUP BY 1`,
      recent: await tx.$queryRaw<{ id: string; type: string; n: number }[]>`
        SELECT "vehicleId" AS "id", "type", sum("count")::int AS "n" FROM "AlertDay"
        WHERE "companyId" = ${companyId} AND "vehicleId" = ANY(${ids}) AND "day" BETWEEN ${dayText(Math.max(q.from, q.to - 29))}::date AND ${dayText(q.to)}::date
        GROUP BY 1, 2`,
    })),
    db.towerCase.findMany({
      where: { vehicleId: { in: ids }, OR: [{ closedAt: null }, { openedAt: { gte: new Date(`${dayText(q.from)}T00:00:00+05:00`) } }] },
      select: { vehicleId: true, openedAt: true, closedAt: true },
    }),
    db.towerAlert.groupBy({
      by: ["status"],
      where: { vehicleId: { in: ids }, at: { gte: new Date(`${dayText(q.from)}T00:00:00+05:00`), lt: new Date(`${dayText(q.to + 1)}T00:00:00+05:00`) } },
      _count: true,
    }),
  ]);

  const alerts = new Map(facts.span.map((s) => [s.id, { first: dayOf(s.first)!, last: dayOf(s.last)! }]));
  const vehicles: TrendVehicle[] = [];
  let unread = 0;
  let noStart = 0;
  let growing = 0;
  let readAt: Date | null = null;
  for (const v of picked) {
    const t = v.tower;
    const [readFrom, readTo] = [dayOf(t?.trendFrom), dayOf(t?.trendTo)];
    const alert = alerts.get(v.id);
    // An alert proves the vehicle was online, also when no last contact is known.
    const online = Math.max(t?.found && t.lastSeenAt ? pkDay(t.lastSeenAt) : -Infinity, alert?.last ?? -Infinity);
    if (!t || !Number.isFinite(online) || readFrom === null || readTo === null) {
      unread++;
      continue;
    }
    if (t.trendReadAt && (!readAt || t.trendReadAt > readAt)) readAt = t.trendReadAt;
    const installed = dayOf(v.installDate);
    // In service since the installation, or since the first alert when that is earlier or no date is known.
    if (installed === null && alert === undefined) {
      noStart++;
      continue;
    }
    const start = Math.min(installed ?? Infinity, alert?.first ?? Infinity);
    if (readFrom > Math.max(q.from, installed ?? q.from)) growing++;
    vehicles.push({ id: v.id, plate: v.plate, group: groupOf(v), from: Math.max(start, readFrom), to: Math.min(readTo, online) });
  }

  const t = trendsOf(vehicles, cells, q.from, q.to);
  const old = trendsOf(vehicles, cellsBefore, before.from, before.to);
  const hours: Partial<Record<Kind | Signal, number[]>> = {};
  for (const h of facts.hours) {
    const kind = kindOf(h.type);
    if (kind) hours[kind] = h.hours.map((n, i) => n + (hours[kind]?.[i] ?? 0));
  }
  const recent = new Map<string, number>();
  for (const r of facts.recent) {
    const kind = kindOf(r.type);
    if (kind && !isSignal(kind) && KINDS[kind].golden) recent.set(r.id, (recent.get(r.id) ?? 0) + r.n);
  }
  const reviewed = (s: string) => reviews.find((r) => r.status === s)?._count ?? 0;
  return {
    t,
    by,
    /** How the rate changed against the same length before; null when too few of those days were read. */
    change: old.days >= t.days / 2 && old.rate > 0 ? (t.rate - old.rate) / old.rate : null,
    hours,
    priority: priorityList(t.vehicles, recent),
    repeat: repeatList(t.vehicles),
    reward: rewardList(t.vehicles, length),
    findings: findingsOf(t, hours),
    about: new Map(picked.map((v) => [v.id, { code: v.code, transporter: v.transporter, fleet: v.fleet }])),
    groupNames: [...new Set(all.map(groupOf))].sort((a, b) => a.localeCompare(b)),
    open: new Set(cases.filter((c) => !c.closedAt).map((c) => c.vehicleId)),
    follow: { opened: cases.filter((c) => pkDay(c.openedAt) >= q.from && pkDay(c.openedAt) <= q.to).length, open: cases.filter((c) => !c.closedAt).length, valid: reviewed("VALID"), wrong: reviewed("FALSE") },
    /** Vehicles left out and why; `growing`: their older days are still being read. */
    missing: { unread, noStart, growing },
    readAt: readAt as Date | null,
  };
}
export type TrendView = Awaited<ReturnType<typeof view>>;

export const trendsService = { view };