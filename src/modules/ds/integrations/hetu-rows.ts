/**
 * Hetu's vehicle list (dbo.VehicleList) → the rows of a DriveSense "Vehicle Information" export, so the scheduled
 * Hetu sync runs the very rules of the file upload (importer/fleet-export.ts). Pure, so it is unit-tested.
 */
import type { Account, ExportVehicle } from "@/modules/ds/importer/fleet-export";
import type { FleetReport } from "@/modules/ds/importer/vehicle-info";

export type HetuVehicleRow = {
  LicenseNum: string | null;
  MotorcadeName: string | null;
  CompanyName: string | null;
  DeviceNum: string | null;
  SimNum: string | null;
  InstallDateTime: Date | string | null;
  /** Last position of this vehicle, as text (Pakistan time). */
  LastAt?: string | null;
};

/** Read-only: the columns the sync needs, nothing else. */
export const HETU_VEHICLES_SQL = `SELECT v.LicenseNum, v.MotorcadeName, v.CompanyName, v.DeviceNum, v.SimNum, v.InstallDateTime, p.LastAt
FROM dbo.VehicleList v LEFT JOIN (SELECT LicenseNum, CONVERT(varchar(19), MAX(PositioningDateTime), 120) AS LastAt
  FROM dbo.VehicleLatestPositionLatestData GROUP BY LicenseNum) p ON p.LicenseNum = v.LicenseNum
WHERE v.LicenseNum IS NOT NULL AND LTRIM(RTRIM(v.LicenseNum)) <> ''`;

const t = (s: string | null | undefined) => (s ?? "").trim();
function isoDay(v: Date | string | null): string {
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? "" : v.toISOString().slice(0, 10);
  const s = t(v).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : "";
}

export function hetuToExportRows(rows: HetuVehicleRow[], account?: Account): ExportVehicle[] {
  return rows
    .filter((r) => t(r.LicenseNum))
    .map((r) => ({
      ...(account && { account }),
      plate: t(r.LicenseNum),
      group: t(r.MotorcadeName) || t(r.CompanyName),
      device: t(r.DeviceNum),
      sim: t(r.SimNum),
      installedOn: isoDay(r.InstallDateTime),
      ...(r.LastAt && { lastAt: r.LastAt }),
    }));
}

/** Writing is worth it only when the plan changes something; otherwise a run leaves the portal untouched. */
export const fleetChanges = (r: FleetReport) =>
  r.added + r.madeActive + r.devicesAdded + r.devicesTakenOut.length + r.serialsFilledIn + r.deviceMovedAway.length;
