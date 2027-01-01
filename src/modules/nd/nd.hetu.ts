import "server-only";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import { withSaved } from "@/lib/saved-settings";
import { vehicleKey } from "./nd.source";

/**
 * Hetu, the device platform ("vehicle-openapi") that DriveSense copies its alerts from. FieldServe reads three things
 * from it directly, so a test does not wait for the DriveSense sync:
 *  - the alerts:           GET alarm/commonAlarm/list and alarm/asAlarm/list (?licenseNum=a,b&startTime&endTime&alarmType=x,y)
 *  - their photos/videos:  each alert's `fileNum`, or GET alarm/file/list when that is missing
 * The token (sent as is in the Authorization header) comes one of two ways:
 *  - borrowed from DriveSense (default): its sync service signs in to Hetu and saves the token in its database, and
 *    GET ApiSchedule/GetApiToken (DriveSense API) gives the newest one. FieldServe never signs in itself, so it cannot push
 *    DriveSense's token out. Kept 5 minutes; on Hetu code 401 it is fetched again once.
 *  - own sign-in, when HETU_APP_CID and HETU_APP_SECRET are set: POST sys/login { appCid, appSecret } (Hetu Open API
 *    docs); the answer gives `data.Authorization` and `data.expiresIn` (valid 2 hours).
 * Answers are { code: 200, data: [...] }; code 401 means the token is no longer good. Times are Pakistan time "YYYY-MM-DD HH:mm:ss".
 * commonAlarm/list takes a comma list of alarm types; asAlarm/list takes one numeric type, so it is asked for all
 * types and filtered here.
 * Only alert fields are read; no driver details.
 */

export type HetuTokenSource =
  | { kind: "login"; loginPath: string; appCid: string; appSecret: string }
  | { kind: "borrow"; load: () => Promise<string> };
export type HetuSettings = { url: string; token: HetuTokenSource };

/** One alert from Hetu. */
export type HetuAlert = {
  alarmNo: string;
  vehicleNo: string;
  alarmType: string;
  /** Pakistan time "YYYY-MM-DD HH:mm:ss". */
  at: string;
  location: string | null;
  /** Photos/videos of the alert, when Hetu says (null: not given). */
  files: number | null;
};

/** One device as Hetu has it now: the vehicle it is bound to ("" when none) and when it was last online. */
export type HetuDevice = { serial: string; plate: string; company: string; lastAt: string | null; online: boolean };

export class HetuError extends Error {
  /** Hetu itself says that the vehicle is offline. */
  offline = false;
}

const TIMEOUT_MS = 15_000;
/** Sign in again this long before the token runs out (as DriveSense's sync does). */
const RENEW_SECONDS = 1800;
/** How long a token borrowed from DriveSense is used before asking DriveSense again. */
const BORROW_MS = 5 * 60_000;


/** Hetu settings (Settings, Connections, or .env): own sign-in when HETU_APP_CID/SECRET are set, otherwise the token borrowed via `borrow`. */
export function hetuSettingsNow(borrow: (() => Promise<string>) | null): HetuSettings | null {
  const e = withSaved(env);
  if (!e.HETU_API_URL || e.NODE_ENV === "test") return null;
  if (e.HETU_APP_CID && e.HETU_APP_SECRET) {
    return {
      url: e.HETU_API_URL,
      token: { kind: "login", loginPath: e.HETU_LOGIN_PATH || "sys/login", appCid: e.HETU_APP_CID, appSecret: e.HETU_APP_SECRET },
    };
  }
  return borrow ? { url: e.HETU_API_URL, token: { kind: "borrow", load: borrow } } : null;
}

/** "YYYY-MM-DD HH:mm:ss" from a Hetu time, or null. */
function stamp(s: unknown): string | null {
  const m = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}(?::\d{2})?)/.exec(typeof s === "string" ? s.trim() : "");
  return m ? `${m[1]} ${m[2].length === 5 ? `${m[2]}:00` : m[2]}` : null;
}

type Row = {
  alarmNo?: string | null;
  licenseNum?: string | null;
  alarmType?: string | null;
  startTime?: string | null;
  location?: string | null;
  fileNum?: number | string | null;
};

export function createHetuClient(settings: HetuSettings, fetchImpl: typeof fetch = fetch) {
  const base = settings.url.endsWith("/") ? settings.url : `${settings.url}/`;
  let token: { value: string; until: number } | null = null;
  let signingIn: Promise<string> | null = null;
  const cache = new Map<string, { until: number; value: Promise<unknown> }>();

  async function call(url: string, init: RequestInit): Promise<{ code?: number; message?: string; data?: unknown }> {
    let res: Response;
    try {
      res = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS), cache: "no-store" });
    } catch (err) {
      logger.warn({ err, path: url.replace(base, "").split("?")[0] }, "hetu.unreachable");
      throw new HetuError("Hetu could not be reached.");
    }
    const body = (await res.json().catch(() => null)) as { code?: number; message?: string; data?: unknown } | null;
    if (!body) throw new HetuError(`Hetu sent an answer it could not read (${res.status}).`);
    return body;
  }

  async function signIn(): Promise<string> {
    const source = settings.token;
    if (source.kind === "borrow") {
      const value = (await source.load().catch((err) => {
        logger.warn({ err }, "hetu.borrow.failed");
        throw new HetuError("Could not get the Hetu token from DriveSense.");
      })).trim();
      if (!value) throw new HetuError("DriveSense has no Hetu token saved.");
      token = { value, until: Date.now() + BORROW_MS };
      return value;
    }
    const body = await call(`${base}${source.loginPath.replace(/^\//, "")}`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json", "Accept-Language": "en-US" },
      body: JSON.stringify({ appCid: source.appCid, appSecret: source.appSecret }),
    });
    const data = body.data as { Authorization?: string; expiresIn?: number | string } | undefined;
    if (body.code !== 200 || !data?.Authorization) {
      logger.warn({ code: body.code }, "hetu.signin.failed");
      throw new HetuError("Hetu refused the sign-in. Check the App ID and the App secret.");
    }
    // The docs call expiresIn both "seconds" (example 86399) and "ms timestamp": a huge number is a time to expire at.
    const n = Number(data.expiresIn) || 7200;
    const expiresAt = n > 1e11 ? n : Date.now() + n * 1000;
    token = { value: data.Authorization, until: Math.max(Date.now() + 60_000, expiresAt - RENEW_SECONDS * 1000) };
    return token.value;
  }

  async function currentToken(fresh = false): Promise<string> {
    if (!fresh && token && token.until > Date.now()) return token.value;
    signingIn ??= signIn().finally(() => (signingIn = null));
    return signingIn;
  }

  async function get<T>(path: string, query: Record<string, string>, retried = false): Promise<T> {
    const auth = await currentToken(retried);
    const body = await call(`${base}${path}?${new URLSearchParams(query)}`, {
      headers: { Authorization: auth, accept: "application/json", "Accept-Language": "en-US" },
    });
    if (body.code === 401 && !retried) return get<T>(path, query, true);
    if (body.code !== 200) {
      logger.warn({ code: body.code, path }, "hetu.get.failed");
      const err = new HetuError(`Hetu answered with an error (${body.code ?? "no code"}).`);
      // Its words for "offline", also when English is asked for.
      err.offline = /\u79bb\u7ebf|offline/i.test(body.message ?? "");
      throw err;
    }
    return (body.data ?? []) as T;
  }

  function cached<T>(key: string, ttl: number, load: () => Promise<T>): Promise<T> {
    const hit = cache.get(key);
    if (hit && hit.until > Date.now()) return hit.value as Promise<T>;
    const value = load();
    cache.set(key, { until: Date.now() + ttl, value });
    value.catch(() => cache.delete(key));
    return value;
  }

  /**
   * Every alert of these types on these vehicles from `since` until now (both alarm lists, 100 vehicles a call, each
   * alert once). Newest first. Kept for 1 minute.
   */
  function alerts(vehicleNos: string[], alarmTypes: string[], since: string, until: string): Promise<HetuAlert[]> {
    if (!vehicleNos.length || !alarmTypes.length) return Promise.resolve([]);
    const key = `${since}:${[...alarmTypes].sort().join(",")}:${[...vehicleNos].map(vehicleKey).sort().join(",")}`;
    return cached(key, 60_000, async () => {
      const calls: Promise<Row[]>[] = [];
      for (let i = 0; i < vehicleNos.length; i += 100) {
        const window = { licenseNum: vehicleNos.slice(i, i + 100).join(","), startTime: since, endTime: until };
        const list = (path: string, query: Record<string, string>) =>
          calls.push(get<Row[]>(path, query).then((r) => (Array.isArray(r) ? r : [])));
        list("alarm/commonAlarm/list", { ...window, alarmType: alarmTypes.join(",") });
        list("alarm/asAlarm/list", window);
      }
      const answers = await Promise.allSettled(calls);
      if (answers.every((a) => a.status === "rejected")) throw (answers[0] as PromiseRejectedResult).reason;
      const wanted = new Set(alarmTypes);
      const byNo = new Map<string, HetuAlert>();
      for (const a of answers) {
        if (a.status !== "fulfilled") continue;
        for (const r of a.value) {
          const at = stamp(r.startTime);
          const type = r.alarmType?.trim() ?? "";
          if (!r.alarmNo || !r.licenseNum?.trim() || !at || !wanted.has(type)) continue;
          const n = r.fileNum === null || r.fileNum === undefined || r.fileNum === "" ? null : Number(r.fileNum);
          const files = n !== null && Number.isFinite(n) ? n : null;
          // An alert in both lists: keep what either one gave.
          const had = byNo.get(r.alarmNo);
          byNo.set(r.alarmNo, {
            alarmNo: r.alarmNo,
            vehicleNo: r.licenseNum.trim(),
            alarmType: type,
            at,
            location: r.location?.trim() || had?.location || null,
            files: files ?? had?.files ?? null,
          });
        }
      }
      return [...byNo.values()].sort((x, y) => y.at.localeCompare(x.at));
    });
  }

  /** How many photos/videos Hetu has for one alert (GET alarm/file/list for its vehicle and time). */
  async function fileCount(alert: HetuAlert, until: string): Promise<number> {
    const rows = await get<{ alarmNo?: string | null }[]>("alarm/file/list", {
      startTime: alert.at,
      endTime: until,
      licenseNum: alert.vehicleNo,
    });
    return (Array.isArray(rows) ? rows : []).filter((r) => r.alarmNo === alert.alarmNo).length;
  }

  /** Every device of this account. Throws when Hetu does not answer: an unread list is never an empty one. */
  async function devices(retried = false): Promise<HetuDevice[]> {
    const auth = await currentToken(retried);
    const body = await call(`${base}device/list`, {
      method: "POST",
      headers: { Authorization: auth, "content-type": "application/json", accept: "application/json", "Accept-Language": "en-US" },
      body: "{}",
    });
    if (body.code === 401 && !retried) return devices(true);
    if (body.code !== 200 || !Array.isArray(body.data)) throw new HetuError(`Hetu answered with an error (${body.code ?? "no code"}).`);
    type Raw = { deviceNum?: string | null; licenseNum?: string | null; companyName?: string | null; lastPositionTime?: string | null; onlineStatus?: number | null };
    return (body.data as Raw[])
      .filter((d) => d.deviceNum?.trim())
      .map((d) => ({
        serial: d.deviceNum!.trim(),
        plate: d.licenseNum?.trim() ?? "",
        company: d.companyName?.trim() ?? "",
        lastAt: stamp(d.lastPositionTime),
        online: d.onlineStatus === 1,
      }));
  }

  /** Signs in, and counts the devices this account may read (null: signed in, but the list did not answer). */
  async function check(): Promise<number | null> {
    const auth = await currentToken(true);
    const body = await call(`${base}device/list`, {
      method: "POST",
      headers: { Authorization: auth, "content-type": "application/json", accept: "application/json", "Accept-Language": "en-US" },
      body: "{}",
    }).catch(() => null);
    return body?.code === 200 && Array.isArray(body.data) ? body.data.length : null;
  }

  /** The address of the live video of one camera. Opening it starts the video, as in Hetu's own screen. */
  const liveUrl = (vehicleNo: string, channel: number) =>
    get<string>("video/monitor/realtimeUrl", { licenseNum: vehicleNo, mediaType: "1", channelNum: String(channel), streamType: "1" }).then((u) =>
      typeof u === "string" && u ? u : null,
    );

  return { alerts, fileCount, check, devices, liveUrl };
}

export type HetuClient = ReturnType<typeof createHetuClient>;

let client: HetuClient | null = null;
let clientKey = "";
/**
 * The Hetu client (a new one when the login changes), or null when Hetu is not set up (then DriveSense is used). `borrow` gets the Hetu token
 * from DriveSense (null when DriveSense is not set up either).
 */
export function hetu(borrow: (() => Promise<string>) | null): HetuClient | null {
  const settings = hetuSettingsNow(borrow);
  const key = JSON.stringify(settings);
  if (key !== clientKey) {
    clientKey = key;
    client = settings ? createHetuClient(settings) : null;
  }
  return client;
}
