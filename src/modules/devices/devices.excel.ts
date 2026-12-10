import "server-only";
import { deviceListWhere } from "./devices.service";
import type { DeviceListQuery } from "./devices.schema";
import type { AppDb } from "@/lib/db";
import { BadRequestError } from "@/lib/errors";
import { buildWorkbook, EXPORT_MAX_ROWS } from "@/lib/excel";

export const devicesExcel = {
  /**
   * The stock as an Excel file. The first four columns are the ones the upload reads, so the file can be corrected and
   * uploaded again; Status and Vehicle No are for information and are ignored by the upload.
   */
  async export(db: AppDb, q: Pick<DeviceListQuery, "status" | "search">): Promise<Buffer> {
    const rows = await db.device.findMany({
      where: deviceListWhere(q),
      orderBy: [{ createdAt: "desc" }, { deviceId: "asc" }],
      take: EXPORT_MAX_ROWS + 1,
    });
    if (rows.length > EXPORT_MAX_ROWS) {
      throw new BadRequestError(`More than ${EXPORT_MAX_ROWS} devices match. Narrow the search and export again.`);
    }
    const used = rows.map((r) => r.installationId).filter((x): x is string => !!x);
    const vehicles = used.length
      ? new Map(
          (await db.installation.findMany({ where: { id: { in: used } }, select: { id: true, vehicleNo: true } })).map(
            (i) => [i.id, i.vehicleNo],
          ),
        )
      : new Map<string, string>();
    return buildWorkbook({
      name: "Devices",
      headers: ["Device ID", "SIM No", "Device Type", "IMEI", "Status", "Vehicle No"],
      widths: [16, 16, 26, 20, 12, 16],
      textColumns: [1, 2, 4, 6],
      rows: rows.map((r) => [
        r.deviceId,
        r.simNo,
        r.deviceType,
        r.imei,
        r.status === "USED" ? "Installed" : "Free",
        r.installationId ? (vehicles.get(r.installationId) ?? "") : "",
      ]),
    });
  },
};
