import "server-only";
import { createDb, systemDb, tenantContext } from "@/lib/ds/db";
import { logger } from "@/lib/ds/logger";
import { importJobTracker, readLast, type JobsClient, type JobTrackerSummary } from "./jobtracker";
import { syncZoho, zohoEveryMinutes, type ZohoSummary } from "./zoho";
import { zohoConnection, zohoCreds } from "./zoho-connect";

/** The client the scheduled jobs work for (old portal: CLIENT_IDS[0]). */
export const jobsClient = () => process.env.INTEGRATIONS_CLIENT || "ul";

/** That client as an FSM Customer (legacyId = INTEGRATIONS_CLIENT), or null when it is not in FSM yet. */
async function jobsClientRef(): Promise<JobsClient | null> {
  const key = jobsClient();
  const c = await systemDb("ds-integration-jobs").customer.findFirst({
    where: { legacyId: key, isActive: true },
    select: { id: true, companyId: true },
    orderBy: { createdAt: "asc" },
  });
  return c ? { id: c.id, key, companyId: c.companyId } : null;
}
export const jobTrackerEveryMinutes = () => Math.max(5, Number(process.env.JOBTRACKER_SYNC_MINUTES) || 30);

/** Admin › Job Tracker & Zoho status (no secrets). */
export async function integrationStatus(db: ReturnType<typeof createDb>) {
  const [jt, zo, conn] = await Promise.all([
    readLast<JobTrackerSummary>(db, "jobtracker_last"),
    readLast<ZohoSummary>(db, "zoho_last"),
    zohoConnection(db),
  ]);
  return {
    jobTracker: { last: jt, auto: !!process.env.JOBTRACKER_EXPORT_URL, everyMinutes: jobTrackerEveryMinutes() },
    zoho: { on: !!conn.source, connection: conn, last: zo, everyMinutes: zohoEveryMinutes() },
  };
}

/** Scheduled Job Tracker pull: only when JOBTRACKER_EXPORT_URL is set (a download link for the same .xlsx). */
export async function pullJobTracker() {
  const url = process.env.JOBTRACKER_EXPORT_URL;
  if (!url) return;
  const auth = process.env.JOBTRACKER_AUTH_HEADER;
  try {
    const client = await jobsClientRef();
    if (!client) return;
    const r = await fetch(url, { headers: auth ? { Authorization: auth } : {} });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const out = await importJobTracker(
      createDb(tenantContext(client, null, null)),
      client,
      Buffer.from(await r.arrayBuffer()),
      "scheduled",
    );
    if (out.added) logger.info({ added: out.added, from: out.from, to: out.to }, "jobtracker.pulled");
  } catch (err) {
    logger.error({ err: String(err) }, "jobtracker.pull_failed");
  }
}

/** Scheduled Zoho sync: runs when Zoho is connected (server .env, or connected in the portal). */
export async function runZohoSync() {
  const client = await jobsClientRef().catch(() => null);
  if (!client) return;
  const db = createDb(tenantContext(client, null, null));
  try {
    if (!(await zohoCreds(db))) return;
    const r = await syncZoho(db, client);
    if (r.added || r.updated) logger.info({ added: r.added, updated: r.updated }, "zoho.synced");
  } catch (err) {
    logger.error({ err: String(err) }, "zoho.sync_failed");
  }
}

/** Started once by the background worker (src/worker), like the old server's timers at boot. */
export function startIntegrationJobs() {
  if (process.env.JOBTRACKER_EXPORT_URL) {
    setTimeout(pullJobTracker, 20_000);
    setInterval(pullJobTracker, jobTrackerEveryMinutes() * 60_000);
    logger.info({ everyMinutes: jobTrackerEveryMinutes() }, "jobtracker.schedule_on");
  }
  // Always scheduled: each run checks whether Zoho is connected, so connecting in the portal needs no restart.
  setTimeout(runZohoSync, 30_000);
  setInterval(runZohoSync, zohoEveryMinutes() * 60_000);
}
