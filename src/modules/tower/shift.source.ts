import "server-only";
import { logger } from "@/lib/logger";
import { hetuAccounts, hetuRead, type HetuSettings } from "@/modules/ds/integrations/hetu-sql";
import { vehicleKey } from "@/modules/nd/nd.source";
import type { Point } from "./shift.rules";

/** Speed over time, from the positions in each client's own ADMS database. Everything here only reads. No place is read. */

/** Vehicles in one question. */
const BATCH = 40;
const pkText = (d: Date) => new Date(d.getTime() + 5 * 3_600_000).toISOString().slice(0, 19).replace("T", " ");

/** The loop join makes the server look up each vehicle in the index, instead of reading a table of many millions of rows. */
export const speedsSql = (n: number) => `SELECT v.i AS I, CONVERT(varchar(19), p.PositioningDateTime, 120) AS At, TRY_CONVERT(float, p.Speed) AS Speed
FROM (VALUES ${Array.from({ length: n }, (_, i) => `(${i}, CONVERT(varchar(50), @p${i}), CONVERT(datetime, @s${i}, 120))`).join(", ")}) v(i, plate, since)
INNER LOOP JOIN dbo.VehicleLatestPosition p ON p.LicenseNum = v.plate AND p.PositioningDateTime >= v.since AND p.PositioningDateTime <= CONVERT(datetime, @until, 120)`;

export type Ask = { key: string; since: Date };
export type Speeds = { /** Keyed by vehicleKey. Missing: this vehicle could not be read. */ points: Map<string, Point[]> };

async function readAccount(s: HetuSettings, asks: Ask[], until: Date): Promise<Map<string, Point[]>> {
  const names = await hetuRead<{ LicenseNum: string }>(s, "SELECT DISTINCT LicenseNum FROM dbo.VehicleList WHERE LicenseNum IS NOT NULL");
  if (!names.length) throw new Error("The database returned no vehicles.");
  const since = new Map(asks.map((a) => [a.key, a.since]));
  const mine = names.flatMap((n) => {
    const key = vehicleKey(n.LicenseNum);
    return since.has(key) ? [{ key, plate: n.LicenseNum, since: since.get(key)! }] : [];
  });
  const out = new Map<string, Point[]>(mine.map((m) => [m.key, []]));
  for (let i = 0; i < mine.length; i += BATCH) {
    const part = mine.slice(i, i + BATCH);
    const rows = await hetuRead<{ I: number; At: string; Speed: number | null }>(s, speedsSql(part.length), {
      until: pkText(until),
      ...Object.fromEntries(part.flatMap((m, n) => [[`p${n}`, m.plate], [`s${n}`, pkText(m.since)]])),
    });
    for (const r of rows) out.get(part[r.I].key)!.push({ at: new Date(`${r.At.replace(" ", "T")}+05:00`), speed: r.Speed ?? 0 });
  }
  return out;
}

/** A vehicle that moved can be in two databases: its positions count together. While a database is away its vehicles are missing. */
export async function admsSpeeds(asks: Ask[], until: Date): Promise<Speeds> {
  const points = new Map<string, Point[]>();
  const accounts = hetuAccounts();
  const answers = await Promise.allSettled(accounts.map((a) => readAccount(a.settings, asks, until)));
  answers.forEach((a, i) => {
    if (a.status === "rejected") return logger.error({ err: String(a.reason), account: accounts[i].name }, "shift.positions_not_read");
    for (const [key, list] of a.value) points.set(key, (points.get(key) ?? []).concat(list));
  });
  return { points };
}