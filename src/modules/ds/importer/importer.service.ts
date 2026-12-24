import "server-only";
import type { CurrentUser } from "@/lib/ds/auth";
import { KNOWN_CLIENTS } from "@/lib/ds/clients";
import { systemTx } from "@/lib/ds/db";
import { ForbiddenError, ValidationError } from "@/lib/ds/errors";
import { logger } from "@/lib/ds/logger";
import { groupTarget, type ExportVehicle } from "./fleet-export";
import { applyDeviceClashes, applyFleetExport, describeClash, readVehicleInfo } from "./vehicle-info";

const MAX_FILES = 10;
const MAX_BYTES = 10 * 1024 * 1024;
const clientName = (id: string) => KNOWN_CLIENTS[id]?.shortName ?? id;

/**
 * Admin › DriveSense files: the same as `pnpm import:fleet` on each file plus `pnpm fix:device-clashes` on all of
 * them, in one transaction. `apply` false only reports what would change. It writes across clients, so Super Admin
 * only (checked by the action).
 */
export async function driveSenseUpload(user: CurrentUser, files: File[], apply: boolean) {
  if (user.role !== "SUPER_ADMIN") throw new ForbiddenError("Only a Super Admin can load DriveSense files.");
  if (!files.length) throw new ValidationError("Choose at least one DriveSense file.");
  if (files.length > MAX_FILES) throw new ValidationError(`At most ${MAX_FILES} files at once.`);
  if (files.reduce((n, f) => n + f.size, 0) > MAX_BYTES)
    throw new ValidationError("The files are larger than 10 MB together.");
  const rows: ExportVehicle[] = [];
  const perFile: { name: string; vehicles: number; loads: string; checkOnly: number }[] = [];
  for (const f of files) {
    let mine: ExportVehicle[];
    try {
      mine = await readVehicleInfo(await f.arrayBuffer());
    } catch (err) {
      throw new ValidationError(`${f.name}: ${err instanceof Error ? err.message : "could not be read"}`);
    }
    rows.push(...mine);
    const by: Record<string, number> = {};
    for (const r of mine) {
      const t = groupTarget(r.group);
      if (t) by[t.customerId] = (by[t.customerId] ?? 0) + 1;
    }
    const loaded = Object.values(by).reduce((a, b) => a + b, 0);
    perFile.push({
      name: f.name,
      vehicles: mine.length,
      loads: Object.entries(by)
        .map(([c, n]) => `${clientName(c)} ${n}`)
        .join(", "),
      checkOnly: mine.length - loaded,
    });
  }

  const out = await systemTx("Admin DriveSense file upload (writes across clients)", user.id, async (tx) => {
    const fleet = await applyFleetExport(tx, user.client.companyId, rows, !apply);
    const clashes = await applyDeviceClashes(tx, user.client.companyId, rows, !apply);
    return { fleet, clashes };
  });
  if (apply)
    logger.info(
      { by: user.email, files: perFile.map((f) => f.name), clashes: out.clashes.plan.length },
      "DriveSense files applied",
    );

  return {
    applied: apply,
    files: perFile,
    clients: out.fleet.reports.map((r) => ({
      client: clientName(r.customerId),
      inFile: r.inFile,
      added: r.added,
      madeActive: r.madeActive,
      devicesAdded: r.devicesAdded,
      devicesTakenOut: r.devicesTakenOut.length,
      activeButNotInFile: r.activeButNotInFile.length,
    })),
    clashes: out.clashes.plan.map(describeClash),
    vehiclesLeftWithoutDevice: out.clashes.uninstalled,
  };
}

export type DriveSenseResult = Awaited<ReturnType<typeof driveSenseUpload>>;
