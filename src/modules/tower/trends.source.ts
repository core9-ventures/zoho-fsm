import "server-only";
import { logger } from "@/lib/logger";
import { hetuRead, type HetuSettings } from "@/modules/ds/integrations/hetu-sql";
import { ndSource } from "@/modules/nd/nd.data";
import { vehicleKey } from "@/modules/nd/nd.source";
import { CAMERA_TYPES, dayText, kindOf, TAMPERED, TREND_TYPES } from "./trends.rules";

/** Alerts per vehicle, day, type and hour, for the trend analysis. Everything here only reads. Times are Pakistan time. */

/** One vehicle (vehicleKey), day and type, with the count of each hour. */
export type DayCount = { key: string; day: string; type: string; hours: number[] };
export const countOf = (d: Pick<DayCount, "hours">) => d.hours.reduce((a, b) => a + b, 0);

const VEHICLES_SQL = `SELECT DISTINCT LicenseNum FROM dbo.VehicleList WHERE LicenseNum IS NOT NULL`;
/** The vehicles of one database. An empty list is a problem on their side. */
export async function admsVehicles(s: HetuSettings): Promise<Set<string>> {
  const keys = new Set((await hetuRead<{ LicenseNum: string }>(s, VEHICLES_SQL)).map((r) => vehicleKey(r.LicenseNum)).filter(Boolean));
  if (!keys.size) throw new Error("The database returned no vehicles.");
  return keys;
}

const SUBTYPE_SQL = `SELECT COLUMN_NAME AS name FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = 'dbo' AND TABLE_NAME = 'VehicleAlarm' AND COLUMN_NAME = 'AlarmSubType'`;

/** Night and continuous driving have no fixed type name, so they are looked for by name. Hidden and removed alerts are left out, as in DriveSense. */
export function admsDaysSql(subType: boolean): string {
  const camera = CAMERA_TYPES.map((t) => `'${t}'`).join(", ");
  const type = subType ? `CASE WHEN AlarmSubType = 'Tampered' AND AlarmType IN (${camera}) THEN '${TAMPERED}' ELSE AlarmType END` : "AlarmType";
  return `WITH a AS (
SELECT LicenseNum, CONVERT(varchar(10), StartDateTime, 120) AS Day, DATEPART(hour, StartDateTime) AS Hour, ${type} AS Type
FROM dbo.VehicleAlarm
WHERE StartDateTime >= CONVERT(datetime, @from, 120) AND StartDateTime < CONVERT(datetime, @to, 120)
AND (AlarmType IN (${TREND_TYPES.map((t) => `'${t}'`).join(", ")}) OR AlarmType LIKE '%night%' OR AlarmType LIKE '%continuous%')
AND ISNULL(Mask, 'N') <> 'Y' AND ISNULL(IsDeleted, 0) = 0)
SELECT LicenseNum, Day, Hour, Type, COUNT(*) AS N FROM a GROUP BY LicenseNum, Day, Hour, Type`;
}

export function tally(rows: { plate: string; day: string; hour: number; type: string; n: number }[]): DayCount[] {
  const out = new Map<string, DayCount>();
  for (const r of rows) {
    const key = vehicleKey(r.plate);
    if (!key || !kindOf(r.type) || !(r.hour >= 0 && r.hour < 24)) continue;
    const id = `${key}|${r.day}|${r.type}`;
    const d = out.get(id) ?? { key, day: r.day, type: r.type, hours: Array<number>(24).fill(0) };
    d.hours[r.hour] += r.n;
    out.set(id, d);
  }
  return [...out.values()];
}

/** The alerts of one database, from day `from` up to and with day `to`. */
export async function admsDays(s: HetuSettings, from: number, to: number): Promise<DayCount[]> {
  const subType = (await hetuRead(s, SUBTYPE_SQL)).length > 0;
  const rows = await hetuRead<{ LicenseNum: string | null; Day: string; Hour: number; Type: string; N: number }>(s, admsDaysSql(subType), {
    from: `${dayText(from)} 00:00:00`,
    to: `${dayText(to + 1)} 00:00:00`,
  });
  return tally(rows.map((r) => ({ plate: r.LicenseNum ?? "", day: r.Day, hour: r.Hour, type: r.Type, n: r.N })));
}

/** The alert names of the last days, for the log: shows a type that is not counted yet. */
export async function admsTypeNames(s: HetuSettings, from: number): Promise<string[]> {
  const rows = await hetuRead<{ AlarmType: string | null }>(
    s,
    `SELECT DISTINCT AlarmType FROM dbo.VehicleAlarm WHERE StartDateTime >= CONVERT(datetime, @from, 120)`,
    { from: `${dayText(from)} 00:00:00` },
  );
  return rows.flatMap((r) => (r.AlarmType ? [r.AlarmType] : []));
}

/** The alerts of vehicles that are in no database, from DriveSense and Hetu. Throws when a part of the answer is missing. */
export async function driveSenseDays(plates: string[], from: number, to: number): Promise<DayCount[]> {
  const until = `${dayText(to)} 23:59:59`;
  const rows = await ndSource.alertList(plates, TREND_TYPES, `${dayText(from)} 00:00:00`, until);
  return tally(
    rows
      .filter((a) => a.at <= until)
      .map((a) => ({
        plate: a.vehicleNo,
        day: a.at.slice(0, 10),
        hour: Number(a.at.slice(11, 13)),
        type: a.subType?.toLowerCase() === "tampered" && CAMERA_TYPES.includes(a.alarmType) ? TAMPERED : a.alarmType,
        n: 1,
      })),
  );
}

/** A vehicle that moved is in two databases: per day and type the larger count, so a copied alert does not count twice. */
export function mergeDays(lists: DayCount[][]): DayCount[] {
  if (lists.length === 1) return lists[0];
  const out = new Map<string, DayCount>();
  for (const d of lists.flat()) {
    const id = `${d.key}|${d.day}|${d.type}`;
    const had = out.get(id);
    if (!had || countOf(d) > countOf(had)) out.set(id, d);
  }
  return [...out.values()];
}

export const logTypes = (account: string, names: string[]) =>
  logger.info({ account, notCounted: names.filter((n) => !kindOf(n)) }, "trends.alert_types");