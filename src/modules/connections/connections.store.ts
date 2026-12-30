import "server-only";
import { systemDb } from "@/lib/db";
import { open } from "@/lib/ds/secret-box";
import { startSavedSettings } from "@/lib/saved-settings";
import { connectionDef, type Values } from "./connections.defs";

const db = () => systemDb("connections");

export const connectionRows = () => db().connection.findMany();

/** Every saved login, opened, under the names of the server settings it replaces. */
async function readAll(): Promise<Values> {
  const out: Values = {};
  for (const row of await connectionRows()) {
    const values = open<Values>(row.sealed);
    if (!values) continue;
    // Also the empty ones: a part the saved login leaves out must not come from the server's own login.
    for (const key of connectionDef(row.key)?.clears ?? []) out[key] = "";
    Object.assign(out, values);
  }
  return out;
}

/** Called when the app and the worker start. */
export const startConnections = () => startSavedSettings(readAll);
