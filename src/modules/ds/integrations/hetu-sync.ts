import "server-only";
import { createDb, systemTx, tenantContext } from "@/lib/ds/db";
import { logger } from "@/lib/ds/logger";
import { applyDeviceClashes, applyFleetExport, describeClash } from "@/modules/ds/importer/vehicle-info";
import { fleetChanges, HETU_VEHICLES_SQL, hetuToExportRows, type HetuVehicleRow } from "./hetu-rows";
import { hetuRead, hetuSettings } from "./hetu-sql";
import { saveLast, type JobsClient } from "./jobtracker";

export type HetuSummary = {
  at: string;
  vehiclesRead: number;
  changed: boolean;
  clients: { client: string; added: number; madeActive: number; devicesAdded: number; devicesTakenOut: number }[];
  clashes: string[];
  error?: string;
};

/**
 * Scheduled Hetu sync: reads Hetu's vehicle list (read-only login) and brings each vehicle's device, SIM and active
 * status up to date, adding new installations, exactly as an uploaded "Vehicle Information" file would (Admin ›
 * DriveSense files). It first plans without writing and writes only when something changed.
 */
export async function syncHetu(client: JobsClient): Promise<HetuSummary | null> {
  const s = hetuSettings();
  if (!s) return null;
  const summary: HetuSummary = {
    at: new Date().toISOString(),
    vehiclesRead: 0,
    changed: false,
    clients: [],
    clashes: [],
  };
  try {
    const rows = hetuToExportRows(await hetuRead<HetuVehicleRow>(s, HETU_VEHICLES_SQL));
    summary.vehiclesRead = rows.length;
    // An empty read is a problem on Hetu's side, never "every vehicle is gone".
    if (!rows.length) throw new Error("Hetu returned no vehicles");
    const reason = "Scheduled Hetu sync (writes across clients)";
    const plan = await systemTx(reason, null, async (tx) => ({
      fleet: await applyFleetExport(tx, client.companyId, rows, true),
      clashes: await applyDeviceClashes(tx, client.companyId, rows, true),
    }));
    summary.changed = plan.fleet.reports.some((r) => fleetChanges(r) > 0) || plan.clashes.plan.length > 0;
    const done = summary.changed
      ? await systemTx(reason, null, async (tx) => ({
          fleet: await applyFleetExport(tx, client.companyId, rows, false),
          clashes: await applyDeviceClashes(tx, client.companyId, rows, false),
        }))
      : plan;
    summary.clients = done.fleet.reports.map((r) => ({
      client: r.customerId,
      added: r.added,
      madeActive: r.madeActive,
      devicesAdded: r.devicesAdded,
      devicesTakenOut: r.devicesTakenOut.length,
    }));
    summary.clashes = done.clashes.plan.map(describeClash);
    if (summary.changed) logger.info({ clients: summary.clients, clashes: summary.clashes.length }, "hetu.synced");
  } catch (err) {
    summary.error = String(err instanceof Error ? err.message : err);
    logger.error({ err: summary.error }, "hetu.sync_failed");
  }
  await saveLast(createDb(tenantContext(client, null, null)), client, "hetu_last", summary);
  return summary;
}
