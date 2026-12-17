import "server-only";
import { env } from "@/lib/env";
import { AppError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { rememberSites, vehicleKey, type NdSite, type NdVehicle } from "./nd.source";

/**
 * The live ND data from the DriveSense API (the .NET backend, NdDataController):
 *  - plants:       GET NdData/GetPlants
 *  - transporters: GET NdData/GetTransporters
 *  - vehicles:     GET NdData/GetAllTripOrdersbyDate — the trips dispatched yesterday, today or tomorrow that are not
 *                  completed, archived or deleted; each gives the vehicle number, plant, transporter and device.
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
const CLOSED_TRIPS = new Set(["completed", "archived", "deleted"]);

export const driveSenseConfigured = () =>
  Boolean(env.DRIVESENSE_API_URL && env.DRIVESENSE_USERNAME && env.DRIVESENSE_PASSWORD) && env.NODE_ENV !== "test";

const base = () => (env.DRIVESENSE_API_URL!.endsWith("/") ? env.DRIVESENSE_API_URL! : `${env.DRIVESENSE_API_URL}/`);

let token: { value: string; until: number } | null = null;
let signingIn: Promise<string> | null = null;

async function signIn(): Promise<string> {
  let res: Response;
  try {
    res = await fetch(`${base()}Users/authenticate`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ username: env.DRIVESENSE_USERNAME, password: env.DRIVESENSE_PASSWORD }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
  } catch (err) {
    logger.warn({ err }, "drivesense.signin.unreachable");
    throw new DriveSenseError("DriveSense could not be reached. Check DRIVESENSE_API_URL and the network.");
  }
  if (!res.ok) {
    logger.warn({ status: res.status }, "drivesense.signin.failed");
    throw new DriveSenseError("DriveSense refused the sign-in. Check DRIVESENSE_USERNAME and DRIVESENSE_PASSWORD.");
  }
  if (!(res.headers.get("content-type") ?? "").includes("json")) {
    throw new DriveSenseError(
      "DRIVESENSE_API_URL answers with a web page, not the DriveSense API. Use the API address (for example https://backend.….com/api/).",
    );
  }
  const body = (await res.json().catch(() => null)) as { token?: string } | null;
  if (!body?.token) throw new DriveSenseError("DriveSense signed in but sent no token. Check DRIVESENSE_API_URL is the DriveSense API.");
  token = { value: body.token, until: Date.now() + TOKEN_HOURS * 3_600_000 };
  return body.token;
}

async function currentToken(fresh = false): Promise<string> {
  if (!fresh && token && token.until > Date.now()) return token.value;
  signingIn ??= signIn().finally(() => {
    signingIn = null;
  });
  return signingIn;
}

/** GET a DriveSense endpoint and return its `result` (signs in again once when the token has expired). */
async function get<T>(path: string, retried = false): Promise<T> {
  const auth = await currentToken(retried);
  let res: Response;
  try {
    res = await fetch(`${base()}${path}`, {
      headers: { authorization: `Bearer ${auth}`, accept: "application/json" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
  } catch (err) {
    logger.warn({ err, path: path.split("?")[0] }, "drivesense.get.unreachable");
    throw new DriveSenseError("DriveSense could not be reached. Try again in a minute.");
  }
  if (res.status === 401 && !retried) return get<T>(path, true);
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

const cache = new Map<string, { until: number; value: Promise<unknown> }>();
function cached<T>(key: string, ttl: number, load: () => Promise<T>): Promise<T> {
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
  pO_No?: string | null;
  pO_no?: string | null;
  po_No?: string | null;
};

/** "YYYY-MM-DD" in Pakistan time, `days` from today. */
function dayIn(days: number) {
  const d = new Date(Date.now() + days * 86_400_000);
  return new Intl.DateTimeFormat("en-CA", { timeZone: ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

async function trips(site?: string): Promise<NdVehicle[]> {
  const q = new URLSearchParams({
    startDate: `${dayIn(-1)}T00:00:00`,
    endDate: `${dayIn(1)}T23:59:59`,
    pageNumber: "1",
    pageSize: "1000",
  });
  if (site) q.set("plantCode", site);
  const result = await get<{ trips?: Trip[] }>(`NdData/GetAllTripOrdersbyDate?${q}`);
  const byVehicle = new Map<string, NdVehicle>();
  for (const t of result.trips ?? []) {
    const vehicleNo = (t.vehicleNumber || t.transporterVehicleNo || "").trim();
    if (!vehicleNo || !t.plantCode) continue;
    if (CLOSED_TRIPS.has((t.status ?? "").toLowerCase())) continue;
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
      },
    };
    // One row per vehicle: the trip with the latest dispatch date.
    const key = vehicleKey(v.vehicleNo);
    const had = byVehicle.get(key);
    if (!had || (v.trip!.dispatchDate ?? "") > (had.trip?.dispatchDate ?? "")) byVehicle.set(key, v);
  }
  return [...byVehicle.values()].sort((a, b) => a.vehicleNo.localeCompare(b.vehicleNo));
}

export const driveSenseSource = {
  sites(): Promise<NdSite[]> {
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
      return list;
    });
  },
  vehicles(site?: string): Promise<NdVehicle[]> {
    return cached(`trips:${site ?? "*"}`, TRIPS_TTL, () => trips(site));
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
