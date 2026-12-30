import { logger } from "./logger";

/**
 * Settings typed in on Settings, Connections, laid over the server's .env. They are read from the database
 * (modules/connections) when the app and the worker start, and again when they are older than half a minute, so a new
 * login works everywhere without a restart. Code that needs one asks `withSaved` each time and never keeps the answer.
 */
type State = { values: Record<string, string>; at: number; load?: () => Promise<Record<string, string>>; busy?: Promise<void> };

const KEEP_MS = 30_000;
// On globalThis: Next.js loads the start-up code and the pages as separate bundles of one process.
const state = ((globalThis as { savedSettings?: State }).savedSettings ??= { values: {}, at: 0 });

function read(): Promise<void> {
  if (!state.load) return Promise.resolve();
  state.busy ??= state
    .load()
    .then((values) => void (state.values = values))
    // The database is away for a moment: go on with what was read before.
    .catch((err) => logger.error({ err: String(err) }, "saved_settings.failed"))
    .finally(() => {
      state.at = Date.now();
      state.busy = undefined;
    });
  return state.busy;
}

/** Called once when the app or the worker starts. */
export function startSavedSettings(load: NonNullable<State["load"]>): Promise<void> {
  state.load = load;
  return read();
}

/** After a change: read again now (a read that was already on its way may still have the old values). */
export async function refreshSavedSettings(): Promise<void> {
  await state.busy;
  await read();
}

/** `base` (the server's own settings) with the saved connections over it. */
export function withSaved<T extends object>(base: T): T {
  if (state.load && Date.now() - state.at > KEEP_MS) void read();
  return { ...base, ...state.values };
}
