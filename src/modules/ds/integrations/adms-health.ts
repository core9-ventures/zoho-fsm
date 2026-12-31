import "server-only";
import { logger } from "@/lib/ds/logger";
import type { Account } from "@/modules/ds/importer/fleet-export";
import type { NdDeviceReading } from "@/modules/nd/nd.fixed";
import { pkTimeAgo, vehicleKey } from "@/modules/nd/nd.source";
import { clientHetu } from "./hetu-clients";
import { hetuAccounts, hetuRead } from "./hetu-sql";

/**
 * When each vehicle was last online and its alerts, from the ADMS databases (read-only logins). Every client's vehicles
 * are in its own account's database, while the one DriveSense login only knows the vehicles of its own site. When a
 * client's own Hetu is connected, its alerts are asked there too: they are there before DriveSense has copied them.
 */

export type AdmsAlert = {
  alarmNo: string;
  vehicleNo: string;
  alarmType: string;
  /** Pakistan time, "YYYY-MM-DD HH:mm:ss". */
  at: string;
  location: string | null;
};

export type AdmsHealth = {
  /** Keyed by vehicleKey. A vehicle that is in no database that answered is missing. */
  readings: Map<string, NdDeviceReading>;
  /** Keyed by vehicleKey. */
  alerts: Map<string, AdmsAlert[]>;
  /** Vehicles of a database whose alerts could not be read: nothing may be said about their alerts. */
  alertsUnread: Set<string>;
  /** Keyed by vehicleKey: numbers of the alerts that DriveSense's team hid or took out. Hetu does not know that and still gives them. */
  hidden: Map<string, Set<string>>;
  /** Accounts that did not answer. While there is one, a missing vehicle may still be in it. */
  failed: string[];
};

type PositionRow = { LicenseNum: string | null; DeviceNum: string | null; LastAt: string | null };
type AlertRow = { AlarmNo: string | null; LicenseNum: string | null; AlarmType: string | null; At: string | null; Location: string | null; Hidden?: number | null };

/** Times are sent as text: the databases keep Pakistan time without a zone. */
export const ADMS_POSITIONS_SQL = `SELECT v.LicenseNum, MAX(v.DeviceNum) AS DeviceNum, CONVERT(varchar(19), MAX(p.PositioningDateTime), 120) AS LastAt
FROM dbo.VehicleList v LEFT JOIN dbo.VehicleLatestPositionLatestData p ON p.LicenseNum = v.LicenseNum
WHERE v.LicenseNum IS NOT NULL AND LTRIM(RTRIM(v.LicenseNum)) <> ''
GROUP BY v.LicenseNum`;

/** Alerts that DriveSense's team hid (Mask) or took out are marked: they are never shown, also not when Hetu gives them. */
export const admsAlertsSql = (types: number) => `SELECT AlarmNo, LicenseNum, AlarmType, CONVERT(varchar(19), StartDateTime, 120) AS At, Location,
CASE WHEN ISNULL(Mask, 'N') = 'Y' OR ISNULL(IsDeleted, 0) <> 0 THEN 1 ELSE 0 END AS Hidden
FROM dbo.VehicleAlarm
WHERE StartDateTime >= CONVERT(datetime, @since, 120) AND AlarmType IN (${Array.from({ length: types }, (_, i) => `@t${i}`).join(", ")})`;

/**
 * One vehicle's alerts, Hetu first: what Hetu gives, then what only the database has. Each alert counts once, and an alert
 * that was hidden in DriveSense stays hidden.
 */
export function hetuFirst(fresh: AdmsAlert[], own: AdmsAlert[], hidden: Set<string>): AdmsAlert[] {
  const byNo = new Map<string, AdmsAlert>();
  for (const a of [...fresh, ...own]) if (!hidden.has(a.alarmNo) && !byNo.has(a.alarmNo)) byNo.set(a.alarmNo, a);
  return [...byNo.values()];
}

const pkDate = (s: string) => new Date(`${s.replace(" ", "T")}+05:00`);
const seenAt = (r: NdDeviceReading | undefined) => (r?.state === "seen" ? r.at.getTime() : r ? 0 : -1);

/** Adds what this client's Hetu has. Without it, or when it does not answer, the alerts of the database stand. */
async function addFresh(a: { key: Account; name: string }, vehicles: PositionRow[], types: string[], since: string, out: AdmsHealth) {
  const hetu = clientHetu(a.key);
  if (!hetu) return;
  const plates = [...new Set(vehicles.map((r) => r.LicenseNum?.trim() ?? "").filter(Boolean))];
  try {
    const fresh = new Map<string, AdmsAlert[]>();
    for (const { alarmNo, vehicleNo, alarmType, at, location } of await hetu.alerts(plates, types, since, pkTimeAgo(-5))) {
      const key = vehicleKey(vehicleNo);
      fresh.set(key, [...(fresh.get(key) ?? []), { alarmNo, vehicleNo, alarmType, at, location }]);
    }
    for (const [key, mine] of fresh) out.alerts.set(key, hetuFirst(mine, out.alerts.get(key) ?? [], out.hidden.get(key) ?? new Set()));
  } catch (err) {
    logger.warn({ err: String(err), account: a.name }, "adms.hetu_not_read");
  }
}

/** Reads every account once. Null when no account is set up. `since` is Pakistan time, "YYYY-MM-DD HH:mm:ss". */
export async function readAdmsHealth(alarmTypes: string[], since: string): Promise<AdmsHealth | null> {
  const accounts = hetuAccounts();
  if (!accounts.length) return null;
  const types = [...new Set(alarmTypes)];
  const out: AdmsHealth = { readings: new Map(), alerts: new Map(), alertsUnread: new Set(), hidden: new Map(), failed: [] };
  for (const a of accounts) {
    const [positions, alerts] = await Promise.allSettled([
      hetuRead<PositionRow>(a.settings, ADMS_POSITIONS_SQL),
      hetuRead<AlertRow>(a.settings, admsAlertsSql(types.length), { since, ...Object.fromEntries(types.map((t, i) => [`t${i}`, t])) }),
    ]);
    // An empty list is a problem on their side, never "every vehicle is gone".
    if (positions.status === "rejected" || !positions.value.length) {
      logger.error({ err: positions.status === "rejected" ? String(positions.reason) : "returned no vehicles", account: a.name }, "adms.positions_not_read");
      out.failed.push(a.name);
      continue;
    }
    if (alerts.status === "rejected") logger.error({ err: String(alerts.reason), account: a.name }, "adms.alerts_not_read");
    for (const r of positions.value) {
      const key = vehicleKey(r.LicenseNum ?? "");
      if (!key) continue;
      const deviceId = r.DeviceNum?.trim() || null;
      const mine: NdDeviceReading = r.LastAt ? { state: "seen", at: pkDate(r.LastAt), deviceId } : { state: "never", deviceId };
      // A vehicle that moved can be in two accounts: the newest position counts.
      if (seenAt(mine) > seenAt(out.readings.get(key))) out.readings.set(key, mine);
      if (alerts.status === "rejected") out.alertsUnread.add(key);
    }
    if (alerts.status === "rejected") continue;
    for (const r of alerts.value) {
      const key = vehicleKey(r.LicenseNum ?? "");
      if (!key || !r.AlarmNo || !r.AlarmType || !r.At) continue;
      if (r.Hidden) {
        out.hidden.set(key, (out.hidden.get(key) ?? new Set<string>()).add(r.AlarmNo));
        continue;
      }
      const list = out.alerts.get(key) ?? [];
      list.push({ alarmNo: r.AlarmNo, vehicleNo: r.LicenseNum!.trim(), alarmType: r.AlarmType, at: r.At, location: r.Location?.trim() || null });
      out.alerts.set(key, list);
    }
    await addFresh(a, positions.value, types, since, out);
  }
  return out;
}
