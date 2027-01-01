import "server-only";
import { createDb, systemTx, tenantContext } from "@/lib/ds/db";
import { logger } from "@/lib/ds/logger";
import { newestPerDevice, type ExportVehicle } from "@/modules/ds/importer/fleet-export";
import { applyDeviceClashes, applyFleetExport, describeClash } from "@/modules/ds/importer/vehicle-info";
import { CLIENT_HETU, readHetuDevices } from "./hetu-clients";
import { markBound } from "./hetu-compare";
import { fleetChanges, HETU_VEHICLES_SQL, hetuToExportRows, type HetuVehicleRow } from "./hetu-rows";
import { hetuAccounts, hetuRead } from "./hetu-sql";
import { saveLast, type JobsClient } from "./jobtracker";

export type HetuSummary = {
  at: string;
  vehiclesRead: number;
  changed: boolean;
  clients: { client: string; added: number; madeActive: number; devicesAdded: number; devicesTakenOut: number; movedAway: string[]; notInDriveSense: string[]; removedThere: string[] }[];
  clashes: string[];
  error?: string;
};

/**
 * Scheduled ADMS (Hetu) sync: reads the vehicle list of every account that is set up (read-only logins) and brings each vehicle's device, SIM and active
 * status up to date, adding new installations, exactly as an uploaded "Vehicle Information" file would (Admin ›
 * DriveSense files). It first plans without writing and writes only when something changed. An account that does not
 * answer is named in `error`; the others go on. `preview` only tells what would change.
 */
export async function syncHetu(client: JobsClient, preview = false): Promise<HetuSummary | null> {
  const accounts = hetuAccounts();
  if (!accounts.length) return null;
  const summary: HetuSummary = {
    at: new Date().toISOString(),
    vehiclesRead: 0,
    changed: false,
    clients: [],
    clashes: [],
  };
  try {
    const read: ExportVehicle[] = [];
    const failed: string[] = [];
    for (const a of accounts) {
      try {
        const mine = hetuToExportRows(await hetuRead<HetuVehicleRow>(a.settings, HETU_VEHICLES_SQL), a.key);
        // An empty read is a problem on their side, never "every vehicle is gone".
        if (!mine.length) throw new Error("returned no vehicles");
        read.push(...mine);
      } catch (err) {
        failed.push(`${a.name}: ${err instanceof Error ? err.message : err}`);
      }
    }
    if (failed.length) {
      summary.error = failed.join("; ");
      logger.error({ err: summary.error }, "hetu.account_failed");
    }
    summary.vehiclesRead = read.length;
    // Where DriveSense lists one device twice, Hetu decides; without an answer, the last time online does.
    const hetu = await readHetuDevices(CLIENT_HETU);
    if (hetu.failed.length) logger.warn({ failed: hetu.failed }, "hetu.devices_not_read");
    const rows = newestPerDevice(markBound(read, hetu.seen));
    // Which client a device is at now can only be told with every list at hand.
    const clashes = (tx: Parameters<typeof applyDeviceClashes>[0], dry: boolean) =>
      failed.length ? { plan: [], uninstalled: 0 } : applyDeviceClashes(tx, client.companyId, rows, dry);
    const reason = "Scheduled Hetu sync (writes across clients)";
    const plan = await systemTx(reason, null, async (tx) => ({
      fleet: await applyFleetExport(tx, client.companyId, rows, true),
      clashes: await clashes(tx, true),
    }));
    summary.changed = plan.fleet.reports.some((r) => fleetChanges(r) > 0) || plan.clashes.plan.length > 0;
    const done = summary.changed && !preview
      ? await systemTx(reason, null, async (tx) => ({
          fleet: await applyFleetExport(tx, client.companyId, rows, false),
          clashes: await clashes(tx, false),
        }))
      : plan;
    summary.clients = done.fleet.reports.map((r) => ({
      client: r.customerId,
      added: r.added,
      madeActive: r.madeActive,
      devicesAdded: r.devicesAdded,
      devicesTakenOut: r.devicesTakenOut.length,
      movedAway: r.deviceMovedAway,
      notInDriveSense: r.activeButNotInFile,
      removedThere: r.removedThere,
    }));
    summary.clashes = done.clashes.plan.map(describeClash);
    if (summary.changed && !preview) logger.info({ clients: summary.clients, clashes: summary.clashes.length }, "hetu.synced");
  } catch (err) {
    summary.error = String(err instanceof Error ? err.message : err);
    logger.error({ err: summary.error }, "hetu.sync_failed");
  }
  if (!preview) await saveLast(createDb(tenantContext(client, null, null)), client, "hetu_last", summary);
  return summary;
}
