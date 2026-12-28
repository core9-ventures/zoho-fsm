import type { PagedResult } from "@/lib/pagination";
import { PHONE_STOCK_MAX, type DeviceChoice, type DeviceLookup } from "@/modules/devices/devices.schema";
import type {
  CustomerChoice,
  InstallationDetail,
  InstallationListItem,
  VehicleLookup,
} from "@/modules/installations/installations.schema";
import { DEFAULT_DEVICE_BRAND, compactVehicleNo, kindOf } from "@/modules/installations/installations.schema";
import type { DeviceOptionNames } from "@/modules/device-options/device-options.schema";
import type { FieldJob, FieldJobDetail, FieldJobList } from "../api/jobTypes";
import type { SyncResponse } from "../api/syncTypes";
import { getDb } from "./db";
import type { Statement } from "./types";

/**
 * What the technician's screens read, kept in the phone database. The API layer saves every answer it gets from the
 * server here, and reads from here when the server cannot be reached. Every function is safe to call when there is no
 * phone database (browser preview): writes do nothing and reads return null.
 *
 * Nothing here talks to the server, and nothing here throws: a problem with the local database must never break a
 * screen that the server could have served.
 */

const now = () => Date.now();
const parse = <T>(text: string) => JSON.parse(text) as T;

async function safe<T>(work: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await work();
  } catch (e) {
    console.error("Phone database error", e);
    return fallback;
  }
}

// ---- Jobs (My jobs) ----

const jobKey = (j: FieldJob) => `${j.workOrderId}|${j.day}|${j.startTime}`;

/** Days ahead the phone keeps jobs, until the server tells it otherwise (it sends `windowDays` with every sync). */
const DEFAULT_WINDOW_DAYS = 7;
/** A job in one of these states stays on the phone even when its visit is outside the window. */
const ALWAYS_KEEP = new Set(["DISPATCHED", "IN_PROGRESS", "ON_HOLD"]);

/** "2026-11-26" + 7 days → "2026-12-03" (calendar dates have no time zone). */
export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** The jobs the phone keeps: visits up to `windowDays` ahead, plus anything in progress or on hold. */
export function jobsInWindow(list: FieldJobList, windowDays = DEFAULT_WINDOW_DAYS): FieldJob[] {
  const last = addDays(list.today, windowDays);
  return list.jobs.filter((j) => j.day <= last || ALWAYS_KEEP.has(j.status));
}

const insertJob = (j: FieldJob, position: number, at: number): Statement => ({
  sql: "INSERT OR REPLACE INTO jobs (id, work_order_id, day, status, position, data, saved_at, deleted) VALUES (?, ?, ?, ?, ?, ?, ?, 0)",
  params: [jobKey(j), j.workOrderId, j.day, j.status, position, JSON.stringify(j), at],
});

export const jobsCache = {
  /** The server's list replaces what was saved (it always sends the complete current list); only the window is kept. */
  save: (list: FieldJobList) =>
    safe(async () => {
      const db = await getDb();
      if (!db) return;
      const at = now();
      await db.batch([
        { sql: "DELETE FROM jobs" },
        ...jobsInWindow(list).map((j, i) => insertJob(j, i, at)),
        {
          sql: "INSERT OR REPLACE INTO meta (key, value) VALUES ('jobs_list', ?)",
          params: [JSON.stringify({ today: list.today, timeZone: list.timeZone, savedAt: at })],
        },
      ]);
    }, undefined),

  load: (): Promise<FieldJobList | null> =>
    safe(async () => {
      const db = await getDb();
      if (!db) return null;
      const meta = (await db.all<{ value: string }>("SELECT value FROM meta WHERE key = 'jobs_list'"))[0];
      if (!meta) return null;
      const { today, timeZone } = parse<{ today: string; timeZone: string }>(meta.value);
      const rows = await db.all<{ data: string }>("SELECT data FROM jobs WHERE deleted = 0 ORDER BY position");
      return { today, timeZone, jobs: rows.map((r) => parse<FieldJob>(r.data)) };
    }, null),

  saveDetail: (job: FieldJobDetail) =>
    safe(async () => {
      const db = await getDb();
      await db?.batch([
        {
          sql: "INSERT OR REPLACE INTO job_details (id, data, saved_at, deleted) VALUES (?, ?, ?, 0)",
          params: [job.id, JSON.stringify(job), now()],
        },
      ]);
    }, undefined),

  loadDetail: (id: string): Promise<FieldJobDetail | null> =>
    safe(async () => {
      const db = await getDb();
      if (!db) return null;
      const row = (await db.all<{ data: string }>("SELECT data FROM job_details WHERE id = ? AND deleted = 0", [id]))[0];
      return row ? parse<FieldJobDetail>(row.data) : null;
    }, null),
};

// ---- Installations (My installations and the form) ----

const searchText = (i: InstallationListItem) =>
  [i.vehicleNo, i.deviceId, i.customerName, i.location].join(" ").toLowerCase();

export type InstallationFilter = { page?: number; pageSize?: number; search?: string; status?: string; customerId?: string };

export const installationsCache = {
  /** Adds or updates rows; it cannot delete, because a page of the server's list is not the whole list. */
  saveList: (items: InstallationListItem[]) =>
    safe(async () => {
      const db = await getDb();
      if (!db) return;
      const at = now();
      await db.batch([
        ...items.map((i) => ({
          sql: "INSERT OR REPLACE INTO installations (id, status, created_at, search_text, data, saved_at, deleted) VALUES (?, ?, ?, ?, ?, ?, 0)",
          params: [i.id, i.status, i.createdAt, searchText(i), JSON.stringify(i), at],
        })),
        // Remembers that the list was saved at least once, so an empty list is not mistaken for "never saved".
        { sql: "INSERT OR REPLACE INTO meta (key, value) VALUES ('installations_saved', ?)", params: [String(at)] },
      ]);
    }, undefined),

  /** The same filters as the server's list, answered from the saved rows. Null when nothing was saved. */
  loadList: (q: InstallationFilter): Promise<PagedResult<InstallationListItem> | null> =>
    safe(async () => {
      const db = await getDb();
      if (!db) return null;
      const saved = (await db.all("SELECT value FROM meta WHERE key = 'installations_saved'"))[0];
      if (!saved) return null;
      const page = Math.max(1, q.page ?? 1);
      const pageSize = Math.max(1, q.pageSize ?? 20);
      const where: string[] = ["deleted = 0"];
      const params: (string | number)[] = [];
      // As on the server: a record waiting for the office's approval is finished for the technician.
      if (q.status === "COMPLETED") where.push("status IN ('COMPLETED', 'IN_APPROVAL')");
      else if (q.status) {
        where.push("status = ?");
        params.push(q.status);
      }
      const term = q.search?.trim().toLowerCase();
      if (term) {
        where.push("search_text LIKE ?");
        params.push(`%${term}%`);
      }
      const clause = where.join(" AND ");
      const total = (await db.all<{ n: number }>(`SELECT COUNT(*) AS n FROM installations WHERE ${clause}`, params))[0]?.n ?? 0;
      const rows = await db.all<{ data: string }>(
        `SELECT data FROM installations WHERE ${clause} ORDER BY created_at DESC LIMIT ? OFFSET ?`,
        [...params, pageSize, (page - 1) * pageSize],
      );
      return { items: rows.map((r) => parse<InstallationListItem>(r.data)), totalCount: total, page, pageSize };
    }, null),

  saveDetail: (d: InstallationDetail) =>
    safe(async () => {
      const db = await getDb();
      await db?.batch([
        {
          sql: "INSERT OR REPLACE INTO installation_details (id, data, saved_at, deleted) VALUES (?, ?, ?, 0)",
          params: [d.id, JSON.stringify(d), now()],
        },
      ]);
    }, undefined),

  loadDetail: (id: string): Promise<InstallationDetail | null> =>
    safe(async () => {
      const db = await getDb();
      if (!db) return null;
      const row = (
        await db.all<{ data: string }>("SELECT data FROM installation_details WHERE id = ? AND deleted = 0", [id])
      )[0];
      return row ? parse<InstallationDetail>(row.data) : null;
    }, null),

  /**
   * The latest finished record of a vehicle among the records saved on this phone (the technician's own), or null.
   * An installation is preferred over a removal or tampering, as on the server.
   */
  findVehicle: (vehicleNo: string): Promise<VehicleLookup | null> =>
    safe(async () => {
      const db = await getDb();
      if (!db) return null;
      const wanted = compactVehicleNo(vehicleNo);
      if (wanted.length < 3) return null;
      const rows = await db.all<{ data: string }>(
        "SELECT data FROM installations WHERE deleted = 0 AND status = 'COMPLETED' AND search_text LIKE ? ORDER BY created_at DESC LIMIT 200",
        [`%${wanted.slice(0, 2).toLowerCase()}%`],
      );
      const same = rows.map((r) => parse<InstallationListItem>(r.data)).filter((i) => compactVehicleNo(i.vehicleNo) === wanted);
      // Newest first by the date of the work, then by when it was saved.
      same.sort((a, b) => b.installDate.localeCompare(a.installDate) || b.createdAt.localeCompare(a.createdAt));
      const item = same.find((i) => kindOf(i.kind) === "INSTALLATION") ?? same[0];
      if (!item) return null;
      const detail = await installationsCache.loadDetail(item.id);
      let customerId = detail?.customerId ?? null;
      if (!customerId && item.customerName) {
        const c = (await db.all<{ id: string }>("SELECT id FROM customers WHERE name = ? AND deleted = 0", [item.customerName]))[0];
        customerId = c?.id ?? null;
      }
      return {
        vehicleNo: item.vehicleNo,
        deviceId: item.deviceId,
        customerId,
        customerName: item.customerName,
        deviceType: item.deviceType,
        deviceBrand: item.deviceBrand ?? DEFAULT_DEVICE_BRAND,
        simNo: detail?.simNo ?? "",
        imei: detail?.imei ?? "",
        location: item.location,
        latitude: detail?.latitude ?? null,
        longitude: detail?.longitude ?? null,
        kind: kindOf(item.kind),
        installDate: item.installDate,
        latestKind: kindOf(same[0].kind),
        latestDate: same[0].installDate,
      };
    }, null),

  /** Forgets one record (after a held record was discarded on the server). */
  remove: (id: string) =>
    safe(async () => {
      const db = await getDb();
      await db?.batch([
        { sql: "DELETE FROM installations WHERE id = ?", params: [id] },
        { sql: "DELETE FROM installation_details WHERE id = ?", params: [id] },
      ]);
    }, undefined),
};

// ---- Companies and sites (the new-installation form) ----

export const customersCache = {
  save: (list: CustomerChoice[]) =>
    safe(async () => {
      const db = await getDb();
      if (!db) return;
      const at = now();
      await db.batch([
        { sql: "DELETE FROM customers" },
        ...list.map((c) => ({
          sql: "INSERT OR REPLACE INTO customers (id, name, data, saved_at, deleted) VALUES (?, ?, ?, ?, 0)",
          params: [c.id, c.name, JSON.stringify(c), at],
        })),
        { sql: "INSERT OR REPLACE INTO meta (key, value) VALUES ('customers_saved', ?)", params: [String(at)] },
      ]);
    }, undefined),

  load: (): Promise<CustomerChoice[] | null> =>
    safe(async () => {
      const db = await getDb();
      if (!db) return null;
      const saved = (await db.all("SELECT value FROM meta WHERE key = 'customers_saved'"))[0];
      if (!saved) return null;
      const rows = await db.all<{ data: string }>("SELECT data FROM customers WHERE deleted = 0 ORDER BY name");
      return rows.map((r) => parse<CustomerChoice>(r.data));
    }, null),
};

// ---- Device stock (free devices of the office's stock, for the new-installation form) ----

export const devicesCache = {
  /** The saved stock entry of a Device ID (capital letters ignored), or null. Everything saved is a free device. */
  find: (deviceId: string): Promise<DeviceLookup | null> =>
    safe(async () => {
      const db = await getDb();
      if (!db) return null;
      const row = (
        await db.all<{ data: string }>("SELECT data FROM devices WHERE device_key = ? ORDER BY saved_at DESC LIMIT 1", [
          deviceId.trim().toLowerCase(),
        ])
      )[0];
      if (!row) return null;
      return { ...parse<DeviceChoice>(row.data), status: "FREE", vehicleNo: "" };
    }, null),

  /** A device used on this phone (a new installation saved here) is no longer free. */
  remove: (deviceId: string) =>
    safe(async () => {
      const db = await getDb();
      await db?.batch([{ sql: "DELETE FROM devices WHERE device_key = ?", params: [deviceId.trim().toLowerCase()] }]);
    }, undefined),
};

/** The statements that bring the saved stock in step with what the server sent (see `SyncResponse.devices`). */
function deviceStatements(devices: NonNullable<SyncResponse["devices"]>, full: boolean, at: number): Statement[] {
  return [
    ...(full ? [{ sql: "DELETE FROM devices" }] : []),
    ...devices.removedIds.map((id) => ({ sql: "DELETE FROM devices WHERE id = ?", params: [id] })),
    ...devices.upserts.map((d) => ({
      sql: "INSERT OR REPLACE INTO devices (id, device_key, data, saved_at) VALUES (?, ?, ?, ?)",
      params: [d.id, d.deviceId.trim().toLowerCase(), JSON.stringify(d), at],
    })),
    // Only the newest devices are kept, so the phone database stays small.
    {
      sql: "DELETE FROM devices WHERE id NOT IN (SELECT id FROM devices ORDER BY saved_at DESC LIMIT ?)",
      params: [PHONE_STOCK_MAX],
    },
  ];
}

// ---- Sync (the whole window in one go) ----

/** What the phone remembers about its last sync. */
export type SyncState = {
  /** The server's clock at the last answer: sent back as `since`. */
  serverTime: string;
  /** When (phone clock) the last sync finished. */
  lastSyncedAt: number;
  /** When the last full copy was made; a full copy is repeated now and then in case an incremental one missed something. */
  lastFullAt: number;
  windowDays: number;
};

export const syncCache = {
  state: (): Promise<SyncState | null> =>
    safe(async () => {
      const db = await getDb();
      if (!db) return null;
      const row = (await db.all<{ value: string }>("SELECT value FROM meta WHERE key = 'sync_state'"))[0];
      return row ? parse<SyncState>(row.value) : null;
    }, null),

  /**
   * Writes one answer of the server in a single transaction: the phone either has all of it or none of it.
   * Lists replace what was saved (so jobs given to someone else, or deleted records, disappear); details are added
   * or updated; details of rows that left the lists are removed.
   * Throws when the write fails, so the caller does not mark the sync as done.
   */
  apply: async (res: SyncResponse, at = now()): Promise<SyncState | null> => {
    const db = await getDb();
    if (!db) return null;
    const previous = await syncCache.state();
    const state: SyncState = {
      serverTime: res.serverTime,
      lastSyncedAt: at,
      lastFullAt: res.full ? at : (previous?.lastFullAt ?? at),
      windowDays: res.windowDays,
    };
    const jobs = jobsInWindow(res.jobs, res.windowDays);
    await db.batch([
      // Jobs
      { sql: "DELETE FROM jobs" },
      ...jobs.map((j, i) => insertJob(j, i, at)),
      {
        sql: "INSERT OR REPLACE INTO meta (key, value) VALUES ('jobs_list', ?)",
        params: [JSON.stringify({ today: res.jobs.today, timeZone: res.jobs.timeZone, savedAt: at })],
      },
      ...res.jobDetails.map((d) => ({
        sql: "INSERT OR REPLACE INTO job_details (id, data, saved_at, deleted) VALUES (?, ?, ?, 0)",
        params: [d.id, JSON.stringify(d), at],
      })),
      { sql: "DELETE FROM job_details WHERE id NOT IN (SELECT work_order_id FROM jobs)" },
      // Installations
      { sql: "DELETE FROM installations" },
      ...res.installations.map((i) => ({
        sql: "INSERT OR REPLACE INTO installations (id, status, created_at, search_text, data, saved_at, deleted) VALUES (?, ?, ?, ?, ?, ?, 0)",
        params: [i.id, i.status, i.createdAt, searchText(i), JSON.stringify(i), at],
      })),
      { sql: "INSERT OR REPLACE INTO meta (key, value) VALUES ('installations_saved', ?)", params: [String(at)] },
      ...res.installationDetails.map((d) => ({
        sql: "INSERT OR REPLACE INTO installation_details (id, data, saved_at, deleted) VALUES (?, ?, ?, 0)",
        params: [d.id, JSON.stringify(d), at],
      })),
      { sql: "DELETE FROM installation_details WHERE id NOT IN (SELECT id FROM installations)" },
      // Companies and sites (only when the server sent them)
      ...(res.customers
        ? [
            { sql: "DELETE FROM customers" },
            ...res.customers.map((c) => ({
              sql: "INSERT OR REPLACE INTO customers (id, name, data, saved_at, deleted) VALUES (?, ?, ?, ?, 0)",
              params: [c.id, c.name, JSON.stringify(c), at],
            })),
            { sql: "INSERT OR REPLACE INTO meta (key, value) VALUES ('customers_saved', ?)", params: [String(at)] },
          ]
        : []),
      // Device stock (only when the server could read it)
      ...(res.devices ? deviceStatements(res.devices, res.full, at) : []),
      { sql: "INSERT OR REPLACE INTO meta (key, value) VALUES ('sync_state', ?)", params: [JSON.stringify(state)] },
    ]);
    return state;
  },
};

// ---- The Device model / Device type lists (the new-installation form) ----

export const deviceOptionsCache = {
  save: (o: DeviceOptionNames) =>
    safe(async () => {
      const db = await getDb();
      await db?.batch([{ sql: "INSERT OR REPLACE INTO meta (key, value) VALUES ('device_options', ?)", params: [JSON.stringify(o)] }]);
    }, undefined),

  load: (): Promise<DeviceOptionNames | null> =>
    safe(async () => {
      const db = await getDb();
      if (!db) return null;
      const row = (await db.all<{ value: string }>("SELECT value FROM meta WHERE key = 'device_options'"))[0];
      return row ? parse<DeviceOptionNames>(row.value) : null;
    }, null),
};
