import "server-only";
import { Client } from "pg";
import { logger } from "./logger";

/**
 * Live updates (legacy server.js:262-275 /api/db/stream + LISTEN/NOTIFY): one LISTEN connection per server process
 * fans "portal_changes" notifications out to the open browser streams of the same client. Works across several
 * server instances, because every instance listens to the same database.
 */
type Sub = { customerIds: readonly string[]; send: () => void };

const g = globalThis as unknown as { liveHub?: { subs: Set<Sub>; ready?: Promise<void> } };
const hub = (g.liveHub ??= { subs: new Set() });

async function connect() {
  const c = new Client({ connectionString: process.env.DATABASE_URL });
  c.on("notification", (n) => {
    for (const s of hub.subs) if (s.customerIds.includes(n.payload ?? "")) s.send();
  });
  c.on("error", (err) => {
    logger.warn({ err }, "live.listener_error");
    hub.ready = undefined; // reconnect on the next subscriber
  });
  await c.connect();
  await c.query("LISTEN portal_changes");
}

/** `customerIds`: the open client, or every client when looking at all of them. */
export async function subscribe(customerIds: readonly string[], send: () => void) {
  hub.ready ??= connect().catch((err) => {
    hub.ready = undefined;
    throw err;
  });
  await hub.ready;
  const s = { customerIds, send };
  hub.subs.add(s);
  return () => hub.subs.delete(s);
}
