import "server-only";
import { createDb, systemDb, tenantContext, type AppDb } from "@/lib/db";
import { logger } from "@/lib/logger";
import { hetuAccounts, type HetuSettings } from "@/modules/ds/integrations/hetu-sql";
import { ndSourceIsLive } from "@/modules/nd/nd.data";
import { pkTimeAgo, vehicleKey } from "@/modules/nd/nd.source";
import { dayText, toDay } from "./trends.rules";
import { following } from "./tower.service";
import { admsDays, admsTypeNames, admsVehicles, countOf, driveSenseDays, logTypes, mergeDays, type DayCount } from "./trends.source";

/**
 * Collects the alerts per day for the trend analysis (worker, every hour): the last days again, because alerts arrive
 * late and get reviewed, and then further back in time, a few weeks an hour, until a year is there. Per vehicle it is
 * kept which days were read. A window that fails changes nothing and is read again an hour later.
 */

export const BACK_DAYS = 365;
const WINDOW = 7;
/** The newest days are always read again. */
const AGAIN = 2;
const WINDOWS_BACK = 6;
const BATCH = 100;
const STOP_AFTER_MS = 40 * 60_000;

export type Member = { id: string; key: string; plate: string; from: number | null; to: number | null };
type Read = (from: number, to: number) => Promise<DayCount[]>;
type Save = (from: number, to: number, rows: DayCount[]) => Promise<void>;

function cover(m: Member, from: number, to: number) {
  if (m.from === null || m.to === null) return Object.assign(m, { from, to });
  // Only days next to the ones already read: there may be no hole in between.
  if (from <= m.to + 1 && to >= m.from - 1) Object.assign(m, { from: Math.min(m.from, from), to: Math.max(m.to, to) });
}

/** Brings one group of vehicles that is read together up to date, then goes back in time. */
export async function collect(members: Member[], today: number, read: Read, save: Save, deadline = Infinity) {
  if (!members.length) return;
  const oldest = today - BACK_DAYS + 1;
  for (const m of members) if (m.to !== null && m.to < oldest) m.from = m.to = null;
  const run = async (from: number, to: number) => {
    const rows = await read(from, to);
    for (const m of members) cover(m, from, to);
    await save(from, to, rows);
  };
  /** A week that is too much for one question is asked day by day. */
  const step = async (from: number, to: number, back: boolean) => {
    try {
      await run(from, to);
    } catch (err) {
      if (from === to) throw err;
      for (let i = 0; i <= to - from; i++) await run(back ? to - i : from + i, back ? to - i : from + i);
    }
  };
  const start = Math.max(oldest, Math.min(...members.map((m) => (m.to === null ? today - WINDOW + 1 : m.to - AGAIN))));
  for (let d = start; d <= today; d += WINDOW) await step(d, Math.min(d + WINDOW - 1, today), false);
  for (let i = 0; i < WINDOWS_BACK && Date.now() < deadline; i++) {
    const reached = Math.max(...members.map((m) => m.from ?? today + 1));
    if (reached <= oldest) return;
    await step(Math.max(oldest, reached - WINDOW), reached - 1, true);
  }
}

/** Replaces the days `from` to `to` of these vehicles, and keeps which days were read. */
export async function saveDays(db: AppDb, companyId: string, members: Member[], from: number, to: number, rows: DayCount[]) {
  const byKey = new Map<string, DayCount[]>();
  for (const r of rows) byKey.set(r.key, [...(byKey.get(r.key) ?? []), r]);
  for (let i = 0; i < members.length; i += BATCH) {
    const part = members.slice(i, i + BATCH);
    const ids = part.map((m) => m.id);
    const days = part.flatMap((m) =>
      (byKey.get(m.key) ?? []).map((r) => ({ vehicleId: m.id, day: r.day, type: r.type, count: countOf(r), hours: r.hours })),
    );
    const read = part.flatMap((m) => (m.from !== null && m.to !== null ? [{ vehicleId: m.id, from: dayText(m.from), to: dayText(m.to) }] : []));
    await db.$rawInContext(async (tx) => {
      await tx.$executeRaw`
        DELETE FROM "AlertDay" WHERE "companyId" = ${companyId} AND "vehicleId" = ANY(${ids})
        AND "day" BETWEEN ${dayText(from)}::date AND ${dayText(to)}::date`;
      await tx.$executeRaw`
        INSERT INTO "AlertDay" ("companyId", "vehicleId", "day", "type", "count", "hours")
        SELECT ${companyId}, x."vehicleId", x."day", x."type", x."count", x."hours"
        FROM jsonb_to_recordset(${JSON.stringify(days)}::jsonb) AS x("vehicleId" text, "day" date, "type" text, "count" int, "hours" int[])`;
      await tx.$executeRaw`
        UPDATE "TowerVehicle" t SET "trendFrom" = x."from", "trendTo" = x."to", "trendReadAt" = now()
        FROM jsonb_to_recordset(${JSON.stringify(read)}::jsonb) AS x("vehicleId" text, "from" date, "to" date)
        WHERE t."vehicleId" = x."vehicleId" AND t."companyId" = ${companyId}`;
    });
  }
}

const asDay = (d: Date | null | undefined) => (d ? toDay(d.toISOString().slice(0, 10)) : null);

export async function readTrends() {
  const accounts = hetuAccounts();
  const askDs = ndSourceIsLive();
  if (!accounts.length && !askDs) return;
  const deadline = Date.now() + STOP_AFTER_MS;
  const today = toDay(pkTimeAgo(0).slice(0, 10));

  const lists = await Promise.allSettled(accounts.map((a) => admsVehicles(a.settings)));
  lists.forEach((l, i) => l.status === "rejected" && logger.error({ err: String(l.reason), account: accounts[i].name }, "trends.vehicles_not_read"));
  // A vehicle in no database that answered may be in the one that did not: then nothing is asked elsewhere.
  const allAnswered = lists.every((l) => l.status === "fulfilled");
  await Promise.allSettled(accounts.map(async (a) => logTypes(a.name, await admsTypeNames(a.settings, today - 1))));

  // The same window of a database is asked once, however many groups need it.
  const asked = new Map<string, Promise<DayCount[]>>();
  const ask = (name: string, s: HetuSettings, from: number, to: number) => {
    const id = `${name}|${from}|${to}`;
    const had = asked.get(id);
    if (had) return had;
    const answer = admsDays(s, from, to);
    asked.set(id, answer);
    return answer;
  };

  const companies = await systemDb("alert history for the trend analysis").vehicle.findMany({
    where: { archived: false, deletedAt: null, company: { isActive: true, deletedAt: null } },
    distinct: ["companyId"],
    select: { companyId: true },
  });
  for (const { companyId } of companies) {
    const db = createDb(tenantContext(companyId, null));
    const vehicles = await db.vehicle.findMany({
      where: { ...following(companyId), tower: { found: true, lastSeenAt: { not: null } } },
      select: { id: true, plate: true, tower: { select: { trendFrom: true, trendTo: true } } },
      orderBy: { id: "asc" },
    });
    const groups = new Map<string, Member[]>();
    for (const v of vehicles) {
      const key = vehicleKey(v.plate);
      if (!key) continue;
      const own = lists.flatMap((l, i) => (l.status === "fulfilled" && l.value.has(key) ? [i] : []));
      const m = { id: v.id, key, plate: v.plate.trim(), from: asDay(v.tower?.trendFrom), to: asDay(v.tower?.trendTo) };
      groups.set(own.join(","), [...(groups.get(own.join(",")) ?? []), m]);
    }
    for (const [own, members] of groups) {
      const parts = own ? [members] : [];
      if (!own && askDs && allAnswered) for (let i = 0; i < members.length; i += BATCH) parts.push(members.slice(i, i + BATCH));
      const mine = own ? own.split(",").map((i) => accounts[Number(i)]) : [];
      for (const part of parts) {
        const read: Read = own
          ? async (from, to) => mergeDays(await Promise.all(mine.map((a) => ask(a.name, a.settings, from, to))))
          : (from, to) => driveSenseDays([...new Set(part.map((m) => m.plate))], from, to);
        try {
          await collect(part, today, read, (from, to, rows) => saveDays(db, companyId, part, from, to, rows), deadline);
          logger.info({ companyId, vehicles: part.length, back: Math.max(...part.map((m) => m.from ?? today)) - today }, "trends.read");
        } catch (err) {
          logger.error({ err: String(err), companyId, from: mine.map((a) => a.name).join(", ") || "DriveSense" }, "trends.not_read");
        }
      }
    }
  }
}