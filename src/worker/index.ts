/**
 * Background worker (pg-boss: its queue lives in PostgreSQL, schema "pgboss"). Run next to the web app:
 *   pnpm worker
 *
 * Schedules
 *   tick              every hour             → for each company whose local clock reads 06:00, queue its daily run
 *   company-daily     once per company/day   → create due maintenance work orders, overdue scan, invoice reminders
 *   location-cleanup  every night 02:30 UTC  → delete GPS points older than 30 days
 *   nd-device-check   every hour at :15      → read when each permanent ND device was last online; open redo and removal tasks
 *   photos-prepare    every hour at :05      → turn waiting photos upright, compress them, make their preview
 *   camera-check      every 10 minutes      → from 07:00: the AI looks at the cameras of every vehicle, once a day
 *   report-emails     every 5 minutes       → send the reports that are due (Settings, Scheduled emails)
 *   tower-read        every hour at :35      → read the health and driving alerts of every vehicle for the Control tower
 *   trends-read       every hour at :50      → alerts per day for the Trend analysis: the last days, then further back
 *   DriveSense service (ds-job): Job Tracker pull, ADMS and Zoho Desk sync, each when it is connected, on their own
 *   timers (JOBTRACKER_SYNC_MINUTES, HETU_SYNC_MINUTES, ZOHO_SYNC_MINUTES)
 * All but tick, location-cleanup and photos-prepare can be paused on Settings, Live functions.
 * Every job is safe to run again: maintenance claims each due date once, reminders and alerts are not repeated.
 */
import "dotenv/config";
import PgBoss from "pg-boss";
import { logger } from "@/lib/logger";
import { unlessPaused } from "@/lib/paused";
import { companiesDueNow, locationCleanup, runCompanyDaily } from "@/modules/automation";
import { checkFixedDevices, checkInstalledVehicles } from "@/modules/nd";
import { photosService } from "@/modules/photos";
import { sendDueReports } from "@/modules/report-emails";
// Not the module index: it also holds the page scope, which loads the sign-in code and cannot run outside Next.js.
// eslint-disable-next-line no-restricted-imports
import { readTower } from "@/modules/tower/tower.service";
// eslint-disable-next-line no-restricted-imports
import { runCameraBot } from "@/modules/tower/camera.service";
// eslint-disable-next-line no-restricted-imports
import { runShiftBot } from "@/modules/tower/shift.service";
import { readTrends } from "@/modules/tower/trends.collect";
import { startConnections } from "@/modules/connections/connections.store";
import { startIntegrationJobs } from "@/modules/ds/integrations/integrations.service";

const QUEUES = ["tick", "company-daily", "location-cleanup", "nd-device-check", "tower-read", "photos-prepare", "report-emails", "camera-check", "trends-read", "shift-check"] as const;

/** pg-boss needs rights to create its own schema, so it uses the owner connection unless told otherwise. */
function connectionString() {
  const raw = process.env.WORKER_DATABASE_URL ?? process.env.DIRECT_DATABASE_URL ?? process.env.DATABASE_URL;
  if (!raw) throw new Error("Set DIRECT_DATABASE_URL (or WORKER_DATABASE_URL) for the worker.");
  const url = new URL(raw);
  url.search = ""; // Prisma's ?schema=public is not a pg option
  return url.toString();
}

async function main() {
  await startConnections();
  const boss = new PgBoss(connectionString());
  boss.on("error", (err) => logger.error({ err }, "worker.error"));
  await boss.start();
  for (const name of QUEUES) await boss.createQueue(name);

  await boss.work("company-daily", async ([job]) => {
    await unlessPaused("company-daily", () => runCompanyDaily((job.data as { companyId: string }).companyId));
  });

  await boss.work("tick", async () => {
    for (const { companyId, day } of await companiesDueNow()) {
      // singletonKey: the same company and day can only be queued once, however often this runs.
      await boss.send("company-daily", { companyId, day }, { singletonKey: `${companyId}:${day}`, retryLimit: 2 });
    }
  });

  await boss.work("location-cleanup", async () => {
    await locationCleanup();
  });

  await boss.work("nd-device-check", async () => {
    await unlessPaused("nd-device-check", async () => {
      await checkFixedDevices();
      await checkInstalledVehicles();
    });
  });

  await boss.work("tower-read", async () => {
    await unlessPaused("tower-read", () => readTower());
  });

  await boss.work("photos-prepare", async () => {
    await photosService.prepareWaiting();
  });

  await boss.work("report-emails", async () => {
    await unlessPaused("report-emails", () => sendDueReports());
  });

  await boss.work("camera-check", async () => {
    await unlessPaused("camera-check", () => runCameraBot());
  });

  await boss.work("shift-check", async () => {
    await unlessPaused("shift-check", () => runShiftBot());
  });

  await boss.work("trends-read", async () => {
    await unlessPaused("trends-read", () => readTrends());
  });

  await boss.schedule("tick", "0 * * * *");
  await boss.schedule("trends-read", "50 * * * *", {}, { expireInMinutes: 55, retryLimit: 0 });
  await boss.schedule("shift-check", "5-59/10 * * * *", {}, { expireInMinutes: 30, retryLimit: 0 });
  await boss.schedule("camera-check", "*/10 * * * *", {}, { expireInMinutes: 30, retryLimit: 0 });
  await boss.schedule("report-emails", "*/5 * * * *", {}, { retryLimit: 0 });
  // The first run after the old data arrives can be long: it stops by itself after 45 minutes and goes on next hour.
  await boss.schedule("photos-prepare", "5 * * * *", {}, { expireInMinutes: 55, retryLimit: 0 });
  await boss.schedule("nd-device-check", "15 * * * *");
  // Thousands of vehicles can take many minutes: no second try beside a slow first one, the next hour reads again.
  await boss.schedule("tower-read", "35 * * * *", {}, { expireInMinutes: 55, retryLimit: 0 });
  await boss.schedule("location-cleanup", "30 2 * * *");
  startIntegrationJobs();
  logger.info("worker.started");

  const stop = async () => {
    logger.info("worker.stopping");
    await boss.stop({ graceful: true, timeout: 20_000 });
    process.exit(0);
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}

main().catch((err) => {
  logger.error({ err }, "worker.failed");
  process.exit(1);
});
