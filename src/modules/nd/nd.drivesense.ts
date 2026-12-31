import "server-only";
import { env } from "@/lib/env";
import { AppError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { withSaved } from "@/lib/saved-settings";
import type { NdDeviceReading } from "./nd.fixed";
import { hetu, type HetuAlert } from "./nd.hetu";
import { rememberSites, vehicleKey, type NdSite, type NdTripStart, type NdVehicle } from "./nd.source";

/**
 * Hetu first (fresh alerts, no DriveSense sync delay), DriveSense when Hetu is not set up or does not answer. When
 * Hetu finds no alert, DriveSense is asked too (a plate written differently in Hetu must not fail a test).
 */
/** The Hetu client, with the token borrowed from DriveSense unless .env gives Hetu's own app ID and secret. */
const hetuClient = () => hetu(driveSenseConfigured() ? hetuToken : null);
export const hetuNow = hetuClient;

async function fromHetu<T>(what: string, load: (h: NonNullable<ReturnType<typeof hetu>>) => Promise<T>): Promise<T | undefined> {
  const h = hetuClient();
  if (!h) return undefined;
  try {
    return await load(h);
  } catch (err) {
    logger.warn({ err, what }, "nd.hetu.fallback_to_drivesense");
    return undefined;
  }
}

/** Alerts straight from Hetu, for any client. Undefined when Hetu is not set up or does not answer. `since` is Pakistan time. */
export const hetuAlerts = (vehicleNos: string[], alarmTypes: string[], since: string): Promise<HetuAlert[] | undefined> =>
  fromHetu("hetuAlerts", (h) => h.alerts(vehicleNos, alarmTypes, since, pkTime(new Date(Date.now() + 5 * 60_000))));

/**
 * The live ND data from the DriveSense API (the .NET backend, NdDataController):
 *  - plants:       GET NdData/GetPlants
 *  - transporters: GET NdData/GetTransporters
 *  - vehicles:     GET NdData/GetAllTripOrdersbyDate — the trips dispatched yesterday, today or tomorrow that are still
 *                  "Created" (the tests are done before the trip starts, so trips In Progress, Completed, Archived or
 *                  Deleted are left out); each gives the vehicle number, plant, transporter and device.
 *  - running trips (Tamper watch): the same API with status "In Progress", dispatched in the last week.
 * The vehicle test (nd.checks.ts) also uses the alert APIs in `driveSenseAlerts` below.
 * It signs in with POST Users/authenticate (a DriveSense account from .env) and keeps the token for 12 hours.
 * Answers are kept for a short time, so the pages do not call DriveSense on every click.
 */

export class DriveSenseError extends AppError {
  constructor(message: string) {
    super(message, 502, "DRIVESENSE_UNAVAILABLE");
  }
}

const TIMEOUT_MS = 15_000;
const TOKEN_HOURS = 12;
const PLANTS_TTL = 10 * 60_000;
const TRIPS_TTL = 60_000;
const ZONE = "Asia/Karachi";
/** Only trips that have not started yet are tested: the tests are the checks before the trip starts. */
const TESTABLE_TRIPS = new Set(["created"]);
/** Trips on the road: the Tamper watch page looks at their alerts. */
const RUNNING_TRIP = "in progress";

let loginKey = "";
/** The login now (Settings, Connections, or .env). When it changed, what was read with the old one is forgotten. */
function login() {
  const { DRIVESENSE_API_URL: url = "", DRIVESENSE_USERNAME: username = "", DRIVESENSE_PASSWORD: password = "" } = withSaved(env);
  const key = JSON.stringify([url, username, password]);
  if (key !== loginKey) {
    loginKey = key;
    token = null;
    signingIn = null;
    cache.clear();
  }
  return { url, username, password };
}

export const driveSenseConfigured = () => {
  const l = login();
  return Boolean(l.url && l.username && l.password) && env.NODE_ENV !== "test";
};

const slash = (url: string) => (url.endsWith("/") ? url : `${url}/`);
const base = () => slash(login().url);

let token: { value: string; until: number } | null = null;
let signingIn: Promise<string> | null = null;

/** Signs in with this login and gives the token. */
export async function signInToDriveSense(l: { url: string; username: string; password: string }): Promise<string> {
  let res: Response;
  try {
    res = await fetch(`${slash(l.url)}Users/authenticate`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ username: l.username, password: l.password }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
  } catch (err) {
    logger.warn({ err }, "drivesense.signin.unreachable");
    throw new DriveSenseError("DriveSense could not be reached. Check the API address and the network.");
  }
  if (!res.ok) {
    logger.warn({ status: res.status }, "drivesense.signin.failed");
    throw new DriveSenseError("DriveSense refused the sign-in. Check the user name and the password.");
  }
  if (!(res.headers.get("content-type") ?? "").includes("json")) {
    throw new DriveSenseError(
      "This address answers with a web page, not the DriveSense API. Use the API address (for example https://backend.….com/api/).",
    );
  }
  const body = (await res.json().catch(() => null)) as { token?: string } | null;
  if (!body?.token) throw new DriveSenseError("DriveSense signed in but sent no token. Check that the address is the DriveSense API.");
  return body.token;
}

async function signIn(): Promise<string> {
  const l = login();
  const key = loginKey;
  const value = await signInToDriveSense(l);
  // The login may have changed meanwhile: then this token is not kept.
  if (key === loginKey) token = { value, until: Date.now() + TOKEN_HOURS * 3_600_000 };
  return value;
}

async function currentToken(fresh = false): Promise<string> {
  login();
  if (!fresh && token && token.until > Date.now()) return token.value;
  signingIn ??= signIn().finally(() => {
    signingIn = null;
  });
  return signingIn;
}

/** GET a DriveSense endpoint and return its `result` (signs in again once when the token has expired). */
async function get<T>(path: string, retried = false, timeoutMs = TIMEOUT_MS): Promise<T> {
  const auth = await currentToken(retried);
  let res: Response;
  try {
    res = await fetch(`${base()}${path}`, {
      headers: { authorization: `Bearer ${auth}`, accept: "application/json" },
      signal: AbortSignal.timeout(timeoutMs),
      cache: "no-store",
    });
  } catch (err) {
    logger.warn({ err, path: path.split("?")[0] }, "drivesense.get.unreachable");
    throw new DriveSenseError("DriveSense could not be reached. Try again in a minute.");
  }
  if (res.status === 401 && !retried) return get<T>(path, true, timeoutMs);
  if (!res.ok) {
    logger.warn({ status: res.status, path: path.split("?")[0] }, "drivesense.get.failed");
    throw new DriveSenseError(`DriveSense answered with an error (${res.status}).`);
  }
  const body = (await res.json().catch(() => null)) as { success?: boolean; message?: string; result?: T } | null;
  if (!body || body.success === false || body.result === undefined) {
    throw new DriveSenseError(body?.message ? `DriveSense: ${body.message}` : "DriveSense sent an answer it could not read.");
  }
  return body.result;
}

/** The Hetu token DriveSense's sync keeps fresh (newest row of its ApiTokens table). */
export async function hetuToken(): Promise<string> {
  const row = await get<{ token?: string | null; Token?: string | null } | null>("ApiSchedule/GetApiToken");
  return row?.token ?? row?.Token ?? "";
}

/** POST a DriveSense endpoint and return its JSON as it is (the alert endpoints do not all wrap it in `result`). */
async function post<T>(path: string, payload: unknown, retried = false): Promise<T> {
  const auth = await currentToken(retried);
  let res: Response;
  try {
    res = await fetch(`${base()}${path}`, {
      method: "POST",
      headers: { authorization: `Bearer ${auth}`, accept: "application/json", "content-type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
  } catch (err) {
    logger.warn({ err, path: path.split("?")[0] }, "drivesense.post.unreachable");
    throw new DriveSenseError("DriveSense could not be reached. Try again in a minute.");
  }
  if (res.status === 401 && !retried) return post<T>(path, payload, true);
  if (!res.ok) {
    logger.warn({ status: res.status, path: path.split("?")[0] }, "drivesense.post.failed");
    throw new DriveSenseError(`DriveSense answered with an error (${res.status}).`);
  }
  const body = (await res.json().catch(() => undefined)) as T | undefined;
  if (body === undefined) throw new DriveSenseError("DriveSense sent an answer it could not read.");
  return body;
}

/**
 * The DriveSense call that gives the address of a camera's live video. DriveSense has none: its own website asks Hetu
 * (video/monitor/realtimeUrl), as we do. Should DriveSense get one, fill it in here and it is asked first.
 */
const LIVE_VIDEO_PATH: ((vehicleNo: string, channel: number) => string) | null = null as ((vehicleNo: string, channel: number) => string) | null;

/** The live video of one camera from DriveSense, or null when it has none. */
export async function driveSenseLiveUrl(vehicleNo: string, channel: number): Promise<string | null> {
  if (!LIVE_VIDEO_PATH || !driveSenseConfigured()) return null;
  const url = await get<unknown>(LIVE_VIDEO_PATH(vehicleNo, channel));
  return typeof url === "string" && url ? url : null;
}

/** "YYYY-MM-DD HH:mm:ss" in Pakistan time, as the DriveSense alert endpoints expect. */
function pkTime(d: Date) {
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(d);
}

/** What DriveSense knows about a vehicle now (GET Vehicle/GetVehicleDetailsWithPosition). */
export type DsVehicleStatus = {
  companyName: string | null;
  imei: string | null;
  deviceNum: string | null;
  /** When the device last sent a position (null if never). */
  lastPosition: Date | null;
};

/** Count of alerts of one type in a time window (POST Alert/GetNDSafetyLedgerSummaryPagination). */
export type DsAlertCount = { alarmType: string; name: string; count: number; latest: string | null };

/** A DriveSense time with no zone, read as if it were UTC (see `serverOffsetMinutes` for its real zone). */
function dsDate(s: string | null | undefined): Date | null {
  if (!s) return null;
  const d = new Date(`${s.replace(" ", "T").replace(/Z$/, "")}Z`);
  return Number.isNaN(d.getTime()) ? null : d;
}

type PositionRow = {
  licenseNum?: string | null;
  companyName?: string | null;
  imei?: string | null;
  deviceNum?: string | null;
  positioningDateTime?: string | null;
};

/**
 * DriveSense sends position times in its server's time zone without saying which (on 18 Dec 2026 it was UTC+1). The
 * zone is read from the fleet: the newest position among a few vehicles on a trip is "now" in that zone, rounded to
 * whole hours. Kept for 6 hours; 0 when it cannot be read.
 */
function serverOffsetMinutes(): Promise<number> {
  return cached("ds-offset", 6 * 3_600_000, async () => {
    const sample = (await driveSenseSource.vehicles().catch(() => [])).slice(0, 8);
    const rows = await Promise.all(
      sample.map((v) =>
        get<PositionRow | null>(`Vehicle/GetVehicleDetailsWithPosition?licenseNum=${encodeURIComponent(v.vehicleNo)}`).catch(() => null),
      ),
    );
    const times = rows.map((r) => dsDate(r?.positioningDateTime)?.getTime()).filter((n): n is number => !!n);
    if (!times.length) return 0;
    const ahead = (Math.max(...times) - Date.now()) / 60_000;
    return Math.abs(ahead) < 30 ? 0 : Math.round(ahead / 60) * 60;
  });
}

/** The DriveSense alert APIs the ND vehicle test uses (see nd.checks.ts). */
export const driveSenseAlerts = {
  async vehicleStatus(vehicleNo: string): Promise<DsVehicleStatus | null> {
    const r = await get<PositionRow | null>(`Vehicle/GetVehicleDetailsWithPosition?licenseNum=${encodeURIComponent(vehicleNo)}`).catch((err) => {
      if (err instanceof DriveSenseError && /could not be reached/.test(err.message)) throw err;
      return null;
    });
    if (!r || !r.licenseNum) return null;
    return {
      companyName: r.companyName?.trim() || null,
      imei: r.imei?.trim() || null,
      deviceNum: r.deviceNum?.trim() || null,
      lastPosition: await (async () => {
        const at = dsDate(r.positioningDateTime);
        return at && new Date(at.getTime() - (await serverOffsetMinutes()) * 60_000);
      })(),
    };
  },

  /**
   * The vehicle number a device is on in DriveSense (GET Vehicle/GetVehicleLatestPositionByDeviceId): the plate, null
   * when the device is on no vehicle, or undefined when DriveSense did not answer. This endpoint is slow (about 15 s),
   * so it gets 40 s and the answer is kept for 10 minutes.
   */
  async plateOfDevice(deviceId: string): Promise<string | null | undefined> {
    if (!deviceId || deviceId === "—") return null;
    return cached(`device-plate:${deviceId}`, 10 * 60_000, async () => {
      const rows = await get<{ licenseNum?: string | null }[] | null>(
        `Vehicle/GetVehicleLatestPositionByDeviceId?deviceId=${encodeURIComponent(deviceId)}`,
        false,
        40_000,
      );
      return (Array.isArray(rows) ? rows : []).find((r) => r.licenseNum?.trim())?.licenseNum?.trim() ?? null;
    }).catch(() => undefined);
  },

  /**
   * Alerts per type in the window. Asks both the ND ledger (Alert/GetNDSafetyLedgerSummaryPagination) and the main
   * ledger (Alert/GetSafetyLedgerSummaryPagination, the portal's Safety Ledger): some vehicles are only in one of them.
   * A type found in both counts once (the larger count).
   */
  async alertCounts(vehicleNo: string, alarmTypes: string[], since: Date): Promise<DsAlertCount[]> {
    if (!alarmTypes.length) return [];
    const fresh = await fromHetu("alertCounts", (h) => h.alerts([vehicleNo], alarmTypes, pkTime(since), pkTime(new Date(Date.now() + 5 * 60_000))));
    if (fresh?.length) {
      const byType = new Map<string, DsAlertCount>();
      for (const a of fresh) {
        const had = byType.get(a.alarmType);
        byType.set(a.alarmType, {
          alarmType: a.alarmType,
          name: a.alarmType,
          count: (had?.count ?? 0) + 1,
          latest: had?.latest && had.latest > a.at ? had.latest : a.at,
        });
      }
      return [...byType.values()];
    }
    const payload = {
      licenseNum: [vehicleNo],
      alarmType: alarmTypes,
      startTime: pkTime(since),
      endTime: pkTime(new Date(Date.now() + 5 * 60_000)),
      alarmLevel: 0,
      processStatus: 2, // processed and not processed
      processType: 0,
      canMask: "N",
    };
    type Row = { alarmType?: string; alertMappingName?: string; alarmCountPerLicenseNum?: number; maxStartTime?: string };
    const ledgers = await Promise.allSettled(
      ["Alert/GetNDSafetyLedgerSummaryPagination", "Alert/GetSafetyLedgerSummaryPagination"].map((path) =>
        post<{ data?: { list?: Row[] } }>(`${path}?pageNum=1&pageSize=50`, payload),
      ),
    );
    if (ledgers.every((l) => l.status === "rejected")) throw (ledgers[0] as PromiseRejectedResult).reason;
    const merged = new Map<string, DsAlertCount>();
    for (const ledger of ledgers) {
      if (ledger.status !== "fulfilled") continue;
      // In one ledger a type can come back twice (processed and not processed): add those up.
      const inLedger = new Map<string, DsAlertCount>();
      for (const row of ledger.value.data?.list ?? []) {
        const type = row.alarmType ?? "";
        const had = inLedger.get(type);
        const latest = row.maxStartTime ?? null;
        inLedger.set(type, {
          alarmType: type,
          name: row.alertMappingName?.trim() || type,
          count: (had?.count ?? 0) + (row.alarmCountPerLicenseNum ?? 0),
          latest: had?.latest && latest && had.latest > latest ? had.latest : (latest ?? had?.latest ?? null),
        });
      }
      for (const [type, c] of inLedger) {
        const had = merged.get(type);
        if (!had || c.count > had.count) merged.set(type, c);
      }
    }
    return [...merged.values()];
  },

  /** The newest alert of these types and how many photos/videos it has: ND ledger first, then the main ledger. */
  async latestAlertFiles(vehicleNo: string, alarmTypes: string[], since: Date): Promise<{ alarmNo: string; files: number } | null> {
    const window = { startTime: pkTime(since), endTime: pkTime(new Date(Date.now() + 5 * 60_000)) };
    const fresh = await fromHetu("latestAlertFiles", async (h) => {
      const newest: HetuAlert | undefined = (await h.alerts([vehicleNo], alarmTypes, window.startTime, window.endTime))[0];
      if (!newest) return null;
      return { alarmNo: newest.alarmNo, files: newest.files ?? (await h.fileCount(newest, window.endTime)) };
    });
    if (fresh) return fresh;
    const ledgers = [
      { details: "Alert/GetNDSafetyLedgerDetailsByAlarmTypeAndLicenseNum", files: "Vehicle/GetNDAlertHandlingDetailByAlarmNo" },
      { details: "Alert/GetSafetyLedgerDetailsByAlarmTypeAndLicenseNum", files: "Vehicle/GetAlertHandlingDetailByAlarmNo" },
    ];
    for (const ledger of ledgers) {
      for (const processStatus of [0, 1]) {
        const rows = await post<{ alarmNo?: string | null }[]>(ledger.details, {
          licenseNum: [vehicleNo],
          alarmType: alarmTypes,
          ...window,
          alarmLevel: 0,
          processStatus,
          mask: "N",
        }).catch(() => []);
        const newest = (Array.isArray(rows) ? rows : []).find((r) => r.alarmNo);
        if (!newest?.alarmNo) continue;
        const detail = await get<{ vehicleAlarmFilesList?: unknown[] | null } | null>(
          `${ledger.files}?alarmNo=${encodeURIComponent(newest.alarmNo)}`,
        ).catch(() => null);
        return { alarmNo: newest.alarmNo, files: detail?.vehicleAlarmFilesList?.length ?? 0 };
      }
    }
    return null;
  },
};

/** One alert from the ledger details (only the fields FieldServe uses; no driver details are read). */
export type DsAlert = {
  alarmNo: string;
  vehicleNo: string;
  alarmType: string;
  name: string | null;
  /** Pakistan time, "YYYY-MM-DD HH:mm:ss". */
  at: string;
  subType: string | null;
  location: string | null;
};

/**
 * Every alert of these types on these vehicles since `since` (Pakistan time): the ND ledger and the main ledger, each
 * for processed and not processed alerts (POST Alert/GetNDSafetyLedgerDetailsByAlarmTypeAndLicenseNum and
 * Alert/GetSafetyLedgerDetailsByAlarmTypeAndLicenseNum). Vehicles go 100 at a time. Kept for 2 minutes.
 */
async function alertList(vehicleNos: string[], alarmTypes: string[], since: string, until?: string): Promise<DsAlert[]> {
  if (!vehicleNos.length || !alarmTypes.length) return [];
  if (!hetuClient()) return dsAlertList(vehicleNos, alarmTypes, since, until);
  // Hetu for the alerts; DriveSense alongside for the team's "Tampered" marks (and any alert Hetu missed).
  const [fresh, ds] = await Promise.allSettled([
    fromHetu("alertList", (h) => h.alerts(vehicleNos, alarmTypes, since, until ?? pkTime(new Date(Date.now() + 5 * 60_000)))),
    dsAlertList(vehicleNos, alarmTypes, since, until),
  ]);
  if (until && ds.status === "rejected") throw ds.reason;
  const hetuRows = fresh.status === "fulfilled" ? fresh.value : undefined;
  if (!hetuRows) {
    if (ds.status === "rejected") throw ds.reason;
    return ds.value;
  }
  const marks = new Map((ds.status === "fulfilled" ? ds.value : []).map((a) => [a.alarmNo, a]));
  const merged = new Map<string, DsAlert>();
  for (const a of hetuRows)
    merged.set(a.alarmNo, {
      alarmNo: a.alarmNo,
      vehicleNo: a.vehicleNo,
      alarmType: a.alarmType,
      name: marks.get(a.alarmNo)?.name ?? null,
      at: a.at,
      subType: marks.get(a.alarmNo)?.subType ?? null,
      location: a.location ?? marks.get(a.alarmNo)?.location ?? null,
    });
  for (const [no, a] of marks) if (!merged.has(no)) merged.set(no, a);
  return [...merged.values()].sort((x, y) => y.at.localeCompare(x.at));
}

/** The DriveSense alert list (both ledgers). */
async function dsAlertList(vehicleNos: string[], alarmTypes: string[], since: string, until?: string): Promise<DsAlert[]> {
  const key = `alerts:${since}:${until ?? ""}:${[...alarmTypes].sort().join(",")}:${[...vehicleNos].sort().join(",")}`;
  return cached(key, 2 * 60_000, async () => {
    type Row = {
      alarmNo?: string | null;
      licenseNum?: string | null;
      alarmType?: string | null;
      alertMappingName?: string | null;
      startTime?: string | null;
      alarmSubType?: string | null;
      location?: string | null;
    };
    const end = until ?? pkTime(new Date(Date.now() + 5 * 60_000));
    const calls: Promise<Row[]>[] = [];
    for (let i = 0; i < vehicleNos.length; i += 100) {
      const licenseNum = vehicleNos.slice(i, i + 100);
      for (const path of ["Alert/GetNDSafetyLedgerDetailsByAlarmTypeAndLicenseNum", "Alert/GetSafetyLedgerDetailsByAlarmTypeAndLicenseNum"])
        for (const processStatus of [0, 1])
          calls.push(
            post<Row[]>(path, { licenseNum, alarmType: alarmTypes, startTime: since, endTime: end, alarmLevel: 0, processStatus, mask: "N" }).then(
              (rows) => (Array.isArray(rows) ? rows : []),
            ),
          );
    }
    const answers = await Promise.allSettled(calls);
    const failed = answers.filter((a) => a.status === "rejected");
    if (until ? failed.length : failed.length === answers.length) throw failed[0].reason;
    const byNo = new Map<string, DsAlert>();
    for (const a of answers) {
      if (a.status !== "fulfilled") continue;
      for (const r of a.value) {
        const at = pkStamp(r.startTime);
        if (!r.alarmNo || !r.licenseNum || !at) continue;
        const had = byNo.get(r.alarmNo);
        byNo.set(r.alarmNo, {
          alarmNo: r.alarmNo,
          vehicleNo: r.licenseNum.trim(),
          alarmType: r.alarmType ?? "",
          name: r.alertMappingName?.trim() || null,
          at,
          subType: r.alarmSubType?.trim() || had?.subType || null,
          location: r.location?.trim() || null,
        });
      }
    }
    return [...byNo.values()].sort((x, y) => y.at.localeCompare(x.at));
  });
}

/**
 * The newest alert of these types per vehicle since `since` (Pakistan time), from the alert summaries of both ledgers
 * (POST Alert/GetNDSafetyLedgerSummaryPagination and Alert/GetSafetyLedgerSummaryPagination). They give one row per
 * vehicle and type with its newest time, so a whole fleet takes one call per 100 vehicles. Keyed by `vehicleKey`; a
 * vehicle missing from the map has no alert, null means it has alerts but no time came back. Kept for 2 minutes.
 */
async function latestAlerts(vehicleNos: string[], alarmTypes: string[], since: string): Promise<Map<string, string | null>> {
  if (!vehicleNos.length || !alarmTypes.length) return new Map();
  const fresh = await fromHetu("latestAlerts", (h) => h.alerts(vehicleNos, alarmTypes, since, pkTime(new Date(Date.now() + 5 * 60_000))));
  if (!fresh) return dsLatestAlerts(vehicleNos, alarmTypes, since);
  const latest = new Map<string, string | null>();
  for (const a of fresh) {
    const k = vehicleKey(a.vehicleNo);
    const had = latest.get(k);
    if (!had || a.at > had) latest.set(k, a.at);
  }
  // Vehicles Hetu has nothing for: DriveSense double-checks before they are called silent.
  const none = vehicleNos.filter((v) => !latest.has(vehicleKey(v)));
  if (none.length) {
    const ds = await dsLatestAlerts(none, alarmTypes, since).catch(() => new Map<string, string | null>());
    for (const [k, at] of ds) latest.set(k, at);
  }
  return latest;
}

/** The newest alert per vehicle from the DriveSense alert summaries. */
async function dsLatestAlerts(vehicleNos: string[], alarmTypes: string[], since: string): Promise<Map<string, string | null>> {
  const key = `latest:${since}:${[...alarmTypes].sort().join(",")}:${[...vehicleNos].sort().join(",")}`;
  return cached(key, 2 * 60_000, async () => {
    type Row = { licenseNum?: string | null; alarmCountPerLicenseNum?: number | null; maxStartTime?: string | null };
    const end = pkTime(new Date(Date.now() + 5 * 60_000));
    const calls: Promise<Row[]>[] = [];
    for (let i = 0; i < vehicleNos.length; i += 100) {
      const payload = {
        licenseNum: vehicleNos.slice(i, i + 100),
        alarmType: alarmTypes,
        startTime: since,
        endTime: end,
        alarmLevel: 0,
        processStatus: 2, // processed and not processed
        processType: 0,
        canMask: "N",
      };
      for (const path of ["Alert/GetNDSafetyLedgerSummaryPagination", "Alert/GetSafetyLedgerSummaryPagination"])
        calls.push(post<{ data?: { list?: Row[] } }>(`${path}?pageNum=1&pageSize=2000`, payload).then((r) => r?.data?.list ?? []));
    }
    const answers = await Promise.allSettled(calls);
    if (answers.every((a) => a.status === "rejected")) throw (answers[0] as PromiseRejectedResult).reason;
    const latest = new Map<string, string | null>();
    for (const a of answers) {
      if (a.status !== "fulfilled") continue;
      for (const r of a.value) {
        if (!r.licenseNum?.trim() || !(r.alarmCountPerLicenseNum ?? 0)) continue;
        const k = vehicleKey(r.licenseNum);
        const at = pkStamp(r.maxStartTime);
        const had = latest.get(k);
        if (had === undefined) latest.set(k, at);
        else if (at && (!had || at > had)) latest.set(k, at);
      }
    }
    return latest;
  });
}

/**
 * When each vehicle last sent a position (GET Vehicle/GetVehicleDetailsWithPosition, one call per vehicle, 6 at a time,
 * each kept for 2 minutes). Keyed by `vehicleKey`: null when it never did, missing when DriveSense did not answer.
 */
async function lastPositions(vehicleNos: string[]): Promise<Map<string, Date | null>> {
  const out = new Map<string, Date | null>();
  const queue = [...new Set(vehicleNos)];
  const worker = async () => {
    for (let v = queue.shift(); v !== undefined; v = queue.shift()) {
      const vehicleNo = v;
      const status = await cached(`position:${vehicleKey(vehicleNo)}`, 2 * 60_000, () => driveSenseAlerts.vehicleStatus(vehicleNo)).catch(
        () => undefined,
      );
      if (status !== undefined) out.set(vehicleKey(vehicleNo), status?.lastPosition ?? null);
    }
  };
  await Promise.all(Array.from({ length: Math.min(6, queue.length) }, worker));
  return out;
}

/**
 * When each vehicle was last online, for the redo and removal bot. Unlike `lastPositions` it keeps "DriveSense gave no
 * answer" and "DriveSense does not know this vehicle" apart from "never online", because a removal depends on it.
 */
async function deviceReadings(vehicleNos: string[]): Promise<Map<string, NdDeviceReading>> {
  const out = new Map<string, NdDeviceReading>();
  const queue = [...new Set(vehicleNos)];
  const offset = queue.length ? await serverOffsetMinutes() : 0;
  const read = async (vehicleNo: string): Promise<NdDeviceReading> => {
    try {
      const r = await get<PositionRow | null>(`Vehicle/GetVehicleDetailsWithPosition?licenseNum=${encodeURIComponent(vehicleNo)}`);
      if (!r?.licenseNum) return { state: "not-found" };
      const deviceId = r.deviceNum?.trim() || null;
      const at = dsDate(r.positioningDateTime);
      return at ? { state: "seen", at: new Date(at.getTime() - offset * 60_000), deviceId } : { state: "never", deviceId };
    } catch (err) {
      return err instanceof DriveSenseError && /not found|does not exist/i.test(err.message) ? { state: "not-found" } : { state: "failed" };
    }
  };
  const worker = async () => {
    for (let v = queue.shift(); v !== undefined; v = queue.shift()) out.set(vehicleKey(v), await read(v));
  };
  await Promise.all(Array.from({ length: Math.min(6, queue.length) }, worker));
  return out;
}

export const driveSenseTamper = { alertList, latestAlerts, lastPositions, deviceReadings };

const cache = new Map<string, { until: number; value: Promise<unknown> }>();
function cached<T>(key: string, ttl: number, load: () => Promise<T>): Promise<T> {
  login();
  const hit = cache.get(key);
  if (hit && hit.until > Date.now()) return hit.value as Promise<T>;
  const value = load();
  cache.set(key, { until: Date.now() + ttl, value });
  // A failed call is not kept, so the next click tries again.
  value.catch(() => cache.delete(key));
  return value;
}

type Plant = { plantCode?: string | null; plantName?: string | null };
type Transporter = { transporterName?: string | null };
type Trip = {
  tripId: number;
  vehicleNumber?: string | null;
  transporterVehicleNo?: string | null;
  plantCode?: string | null;
  transporterName?: string | null;
  deviceNo?: string | null;
  status?: string | null;
  dispatchDate?: string | null;
  actualDispatchDate?: string | null;
  inProgressOn?: string | null;
  pO_No?: string | null;
  pO_no?: string | null;
  po_No?: string | null;
};

/** "YYYY-MM-DD" in Pakistan time, `days` from today. */
function dayIn(days: number) {
  const d = new Date(Date.now() + days * 86_400_000);
  return new Intl.DateTimeFormat("en-CA", { timeZone: ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

/** "YYYY-MM-DD HH:mm:ss" from a DriveSense time (Pakistan time, no zone), or null. */
export function pkStamp(s: string | null | undefined): string | null {
  const m = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}(?::\d{2})?)/.exec(s?.trim() ?? "");
  if (!m) return null;
  return `${m[1]} ${m[2].length === 5 ? `${m[2]}:00` : m[2]}`;
}

/** Trips not started yet ("Created", the vehicle test) or on the road ("In Progress", Tamper watch). */
async function trips(site: string | undefined, kind: "created" | "running" = "created"): Promise<NdVehicle[]> {
  const q = new URLSearchParams({
    // A trip on the road may have been dispatched days ago.
    startDate: `${dayIn(kind === "running" ? -7 : -1)}T00:00:00`,
    endDate: `${dayIn(1)}T23:59:59`,
    pageNumber: "1",
    pageSize: "1000",
  });
  if (site) q.set("plantCode", site);
  if (kind === "running") q.set("status", "In Progress");
  const result = await get<{ trips?: Trip[] }>(`NdData/GetAllTripOrdersbyDate?${q}`);
  const byVehicle = new Map<string, NdVehicle>();
  for (const t of result.trips ?? []) {
    const vehicleNo = (t.vehicleNumber || t.transporterVehicleNo || "").trim();
    if (!vehicleNo || !t.plantCode) continue;
    const status = (t.status ?? "").trim().toLowerCase();
    if (kind === "created" ? !TESTABLE_TRIPS.has(status) : status !== RUNNING_TRIP) continue;
    const v: NdVehicle = {
      vehicleNo: vehicleNo.toUpperCase(),
      site: t.plantCode,
      transporter: t.transporterName?.trim() || "—",
      deviceId: t.deviceNo?.trim() || "—",
      trip: {
        id: t.tripId,
        poNo: t.pO_No ?? t.pO_no ?? t.po_No ?? null,
        status: t.status ?? null,
        dispatchDate: t.dispatchDate ?? null,
        startedAt: pkStamp(t.inProgressOn) ?? pkStamp(t.actualDispatchDate) ?? pkStamp(t.dispatchDate),
      },
    };
    // One row per vehicle: the trip with the latest dispatch date.
    const key = vehicleKey(v.vehicleNo);
    const had = byVehicle.get(key);
    if (!had || (v.trip!.dispatchDate ?? "") > (had.trip?.dispatchDate ?? "")) byVehicle.set(key, v);
  }
  return [...byVehicle.values()].sort((a, b) => a.vehicleNo.localeCompare(b.vehicleNo));
}

/** Trips entered but never driven. A trip with no start time counts only when its status says it ran. */
const NOT_DRIVEN = /^(created|deleted|cancell?ed|rejected|)$/i;
const TRIP_PAGE = 1000;

/** Every trip that started in the period, read week by week. Any part that fails throws: half a history looks idle. */
async function tripsStarted(from: Date, to: Date): Promise<NdTripStart[]> {
  const day = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
  const out: NdTripStart[] = [];
  const seen = new Set<number>();
  for (let a = from.getTime(); a <= to.getTime(); a += 7 * 86_400_000) {
    const end = new Date(Math.min(to.getTime(), a + 6 * 86_400_000));
    // Page by page until one brings nothing new, because the server may send fewer rows than asked.
    for (let page = 1; ; page++) {
      if (page > 100) throw new DriveSenseError("DriveSense sent too many trips to read.");
      const q = new URLSearchParams({
        startDate: `${day(new Date(a))}T00:00:00`,
        endDate: `${day(end)}T23:59:59`,
        pageNumber: String(page),
        pageSize: String(TRIP_PAGE),
      });
      const result = await get<{ trips?: Trip[] } | null>(`NdData/GetAllTripOrdersbyDate?${q}`, false, 40_000);
      if (!Array.isArray(result?.trips)) {
        if (page > 1) break;
        throw new DriveSenseError("DriveSense sent no trip list.");
      }
      const fresh = result.trips.filter((t) => !seen.has(t.tripId));
      if (!fresh.length) break;
      for (const t of fresh) {
        seen.add(t.tripId);
        const vehicleNo = (t.vehicleNumber || t.transporterVehicleNo || "").trim();
        const at = pkStamp(t.inProgressOn) ?? pkStamp(t.actualDispatchDate) ?? (NOT_DRIVEN.test((t.status ?? "").trim()) ? null : pkStamp(t.dispatchDate));
        if (!vehicleNo || !at || /^(deleted|cancell?ed)$/i.test((t.status ?? "").trim())) continue;
        out.push({ vehicleNo, deviceId: t.deviceNo?.trim() ?? "", site: t.plantCode?.trim() || null, at: new Date(`${at.replace(" ", "T")}+05:00`) });
      }
    }
  }
  return out;
}

/** The last plant list DriveSense gave, used while it does not answer (the plants rarely change). */
let lastPlants: NdSite[] | null = null;

export const driveSenseSource = {
  tripsStarted,
  async sites(): Promise<NdSite[]> {
    try {
      return await this.freshSites();
    } catch (err) {
      if (lastPlants) {
        logger.warn({ err }, "nd.drivesense.plants_stale");
        return lastPlants;
      }
      throw err;
    }
  },
  freshSites(): Promise<NdSite[]> {
    return cached("plants", PLANTS_TTL, async () => {
      const plants = await get<Plant[]>("NdData/GetPlants");
      const seen = new Map<string, NdSite>();
      for (const p of plants ?? []) {
        const code = p.plantCode?.trim();
        if (!code || seen.has(code)) continue;
        const name = p.plantName?.trim();
        seen.set(code, { code, name: name && name !== code ? `${name} (${code})` : code });
      }
      const list = [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
      rememberSites(list);
      lastPlants = list;
      return list;
    });
  },
  vehicles(site?: string): Promise<NdVehicle[]> {
    return cached(`trips:${site ?? "*"}`, TRIPS_TTL, () => trips(site));
  },
  /** Vehicles on a trip in progress (Tamper watch). */
  runningVehicles(site?: string): Promise<NdVehicle[]> {
    return cached(`running:${site ?? "*"}`, TRIPS_TTL, () => trips(site, "running"));
  },
  async vehicle(vehicleNo: string): Promise<NdVehicle | undefined> {
    const key = vehicleKey(vehicleNo);
    return (await this.vehicles()).find((v) => vehicleKey(v.vehicleNo) === key);
  },
  transporters(): Promise<string[]> {
    return cached("transporters", PLANTS_TTL, async () => {
      const list = await get<Transporter[]>("NdData/GetTransporters");
      return [...new Set((list ?? []).map((t) => t.transporterName?.trim()).filter((n): n is string => !!n))].sort();
    });
  },
};
