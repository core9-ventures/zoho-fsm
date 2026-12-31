import "server-only";
import { createDb, systemDb, tenantContext } from "@/lib/ds/db";
import { logger } from "@/lib/ds/logger";
import type { LiveFunctionKey } from "@/lib/live-functions";
import { unlessPaused } from "@/lib/paused";
import { withSaved } from "@/lib/saved-settings";
import { hetuAccounts, hetuAccountStatus, hetuEveryMinutes } from "./hetu-sql";
import { syncHetu, type HetuSummary } from "./hetu-sync";
import { companiesOf, importJobTracker, readLast, type JobsClient, type JobTrackerSummary } from "./jobtracker";
import { syncZoho, zohoEveryMinutes, type ZohoSummary } from "./zoho";
import { zohoConnection, zohoCreds } from "./zoho-connect";

/** The client the scheduled jobs work for (old portal: CLIENT_IDS[0]). */
export const jobsClient = () => process.env.INTEGRATIONS_CLIENT || "ul";

/** Every client that can have Job Tracker companies. */
const allClients = async (): Promise<JobsClient[]> =>
  (
    await systemDb("ds-integration-jobs").customer.findMany({
      where: { legacyId: { not: null }, isActive: true },
      select: { id: true, companyId: true, legacyId: true },
      orderBy: { createdAt: "asc" },
    })
  ).map((c) => ({ id: c.id, key: c.legacyId as string, companyId: c.companyId }));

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

/** One read of Hetu covers every client, so its last run is kept once, with the jobs' own client. */
async function hetuStatus() {
  const client = await jobsClientRef();
  return {
    on: !!hetuAccounts().length,
    accounts: hetuAccountStatus(),
    last: client && (await readLast<HetuSummary>(createDb(tenantContext(client, null, null)), "hetu_last")),
    everyMinutes: hetuEveryMinutes(),
  };
}

/** Reads Hetu's vehicle list and brings the fleet up to date; null when the link is not set up. */
export async function runHetuSync() {
  const client = await jobsClientRef();
  return client ? syncHetu(client) : null;
}

/** Admin › Job Tracker & Zoho status (no secrets). */
export async function integrationStatus(db: ReturnType<typeof createDb>, clientKey: string) {
  const [companies, jt, zo, conn, hetu] = await Promise.all([
    companiesOf(db, clientKey),
    readLast<JobTrackerSummary>(db, "jobtracker_last"),
    readLast<ZohoSummary>(db, "zoho_last"),
    zohoConnection(db),
    hetuStatus(),
  ]);
  return {
    hetu,
    jobTracker: { companies, last: jt, auto: !!withSaved(process.env).JOBTRACKER_EXPORT_URL, everyMinutes: jobTrackerEveryMinutes() },
    zoho: { on: !!conn.source, connection: conn, last: zo, everyMinutes: zohoEveryMinutes() },
  };
}

/** Scheduled Job Tracker pull for every client with companies: only when JOBTRACKER_EXPORT_URL is set (a download link for the same .xlsx). */
export async function pullJobTracker() {
  const { JOBTRACKER_EXPORT_URL: url, JOBTRACKER_AUTH_HEADER: auth } = withSaved(process.env);
  if (!url) return;
  try {
    const r = await fetch(url, { headers: auth ? { Authorization: auth } : {} });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const file = Buffer.from(await r.arrayBuffer());
    for (const client of await allClients()) {
      const db = createDb(tenantContext(client, null, null));
      if (!(await companiesOf(db, client.key)).length) continue;
      const out = await importJobTracker(db, client, file, "scheduled");
      if (out.added) logger.info({ client: client.key, added: out.added, from: out.from, to: out.to }, "jobtracker.pulled");
    }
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
  // Always scheduled: each run checks whether its system is connected, so connecting in the portal needs no restart.
  const every = (key: LiveFunctionKey, minutes: number, firstMs: number, job: () => Promise<unknown>) => {
    const run = () => void unlessPaused(key, job).catch((err) => logger.error({ err: String(err) }, `${key}.failed`));
    setTimeout(run, firstMs);
    setInterval(run, minutes * 60_000);
  };
  every("jobtracker-sync", jobTrackerEveryMinutes(), 20_000, pullJobTracker);
  every("zoho-sync", zohoEveryMinutes(), 30_000, runZohoSync);
  every("vehicle-sync", hetuEveryMinutes(), 40_000, runHetuSync);
  logger.info({ jobTracker: !!withSaved(process.env).JOBTRACKER_EXPORT_URL, adms: hetuAccounts().map((a) => a.key) }, "integrations.schedule_on");
}
