import { ApiError } from "../api/http";
import { syncApi } from "../api/sync";
import { syncCache } from "./cache";
import { dbOpenError, getDb, isLocalDbAvailable } from "./db";
import { gpsBacklog } from "./gps";
import { flushOutbox, outboxStatus, refreshOutboxStatus, sweepOrphanFiles } from "./outbox";

/**
 * Keeps the phone database up to date with the server: jobs of the next 7 days plus the ones in progress, the
 * technician's installations and the companies to pick from. The first sync (and one every day) copies everything;
 * the others ask the server only for what changed since the last answer.
 */

const FULL_COPY_EVERY_MS = 24 * 3600_000;
const SYNC_GIVE_UP_MS = 120_000;

export type SyncStatus = {
  /** False in the browser preview (no phone database): nothing to sync. */
  available: boolean;
  syncing: boolean;
  /** When (phone clock) the last sync finished; null if it never did. */
  lastSyncedAt: number | null;
  /** Why the last attempt failed; null when it worked. */
  error: string | null;
  /** True when the last attempt failed only because the server could not be reached. */
  offline: boolean;
};

let status: SyncStatus = { available: isLocalDbAvailable(), syncing: false, lastSyncedAt: null, error: null, offline: false };
const listeners = new Set<() => void>();
const set = (patch: Partial<SyncStatus>) => {
  status = { ...status, ...patch };
  listeners.forEach((fn) => fn());
};

export const syncStatus = {
  get: () => status,
  subscribe: (fn: () => void) => {
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
    };
  },
};

/** Reads the time of the last sync from the phone database (used when the app opens). */
export async function loadSyncStatus(): Promise<void> {
  const state = await syncCache.state();
  await refreshOutboxStatus();
  await gpsBacklog();
  // Housekeeping once per app start: files nobody waits for any more.
  void sweepOrphanFiles().catch(() => undefined);
  set({ lastSyncedAt: state?.lastSyncedAt ?? null, error: null, offline: false });
}

let running: Promise<void> | null = null;

/** Runs one sync (a call while one is running joins it). Never throws: the result is in `syncStatus`. */
export function syncNow(opts: { full?: boolean } = {}): Promise<void> {
  if (!isLocalDbAvailable()) return Promise.resolve();
  if (running) return running;
  let giveUp: ReturnType<typeof setTimeout>;
  const watchdog = new Promise<void>((resolve) => {
    // Safety net: a sync that never ends must not leave the Sync buttons disabled for good.
    giveUp = setTimeout(() => {
      set({ error: "Syncing took too long. Check your connection and try again.", syncing: false });
      running = null;
      resolve();
    }, SYNC_GIVE_UP_MS);
  });
  running = Promise.race([run(opts), watchdog]).finally(() => clearTimeout(giveUp));
  return running;
}

async function run(opts: { full?: boolean }): Promise<void> {
  {
    set({ syncing: true });
    try {
      if (!(await getDb())) {
        // Not a silent "Not synced yet": without the phone database nothing can be saved for offline use.
        const why = dbOpenError();
        set({
          error: `The saved data on this phone could not be opened${why ? ` (${why.slice(0, 120)})` : ""}. Close the app and open it again; if this stays, sign out and sign in.`,
          offline: false,
        });
        return;
      }
      // Changes made on the phone go first: pulling before would overwrite what the technician just did.
      await refreshOutboxStatus();
      await flushOutbox();
      if (outboxStatus.get().pending > 0) {
        set({ error: "No connection. Changes are saved on this phone and will be sent later.", offline: true });
        return;
      }
      const state = await syncCache.state();
      const full = opts.full || !state || Date.now() - state.lastFullAt > FULL_COPY_EVERY_MS;
      const res = await syncApi.get(full ? undefined : state.serverTime);
      const saved = await syncCache.apply(res);
      set({ lastSyncedAt: saved?.lastSyncedAt ?? Date.now(), error: null, offline: false });
    } catch (e) {
      if (e instanceof ApiError && e.isNetwork) set({ error: "No connection. Showing the saved data.", offline: true });
      else if (e instanceof ApiError && e.status === 401) set({ error: null, offline: false }); // signed out: nothing to show
      else set({ error: e instanceof Error ? e.message : "Could not sync.", offline: false });
    } finally {
      set({ syncing: false });
      running = null;
    }
  }
}
