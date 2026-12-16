import "server-only";
import { deviceListWhere, vehiclesOfDevices } from "./devices.service";
import { DEVICE_STATUS_LABEL, type DeviceListQuery, type DeviceStatus } from "./devices.schema";
import type { AppDb } from "@/lib/db";
import { BadRequestError } from "@/lib/errors";
import { buildWorkbook, EXPORT_MAX_ROWS } from "@/lib/excel";
import { dateRangeWhere } from "@/lib/date-range";

export const devicesExcel = {
  /**
   * The stock as an Excel file. The first four columns are the ones the upload reads, so the file can be corrected and
   * uploaded again; Status and Vehicle No are for information and are ignored by the upload.
   */
  async export(db: AppDb, q: Pick<DeviceListQuery, "status" | "search" | "from" | "to">): Promise<Buffer> {
    const rows = await db.device.findMany({
      where: { AND: [deviceListWhere(q), await dateRangeWhere(db, q, "createdAt")] },
      orderBy: [{ createdAt: "desc" }, { deviceId: "asc" }],
      take: EXPORT_MAX_ROWS + 1,
    });
    if (rows.length > EXPORT_MAX_ROWS) {
      throw new BadRequestError(`More than ${EXPORT_MAX_ROWS} devices match. Narrow the search and export again.`);
    }
    const vehicles = await vehiclesOfDevices(db, rows);
    return buildWorkbook({
      name: "Devices",
      headers: ["Device ID", "SIM No", "Device Model", "IMEI", "Status", "Vehicle No", "Customer"],
      widths: [16, 16, 26, 20, 12, 16, 26],
      textColumns: [1, 2, 4, 6],
      rows: rows.map((r) => [
        r.deviceId,
        r.simNo,
        r.deviceType,
        r.imei,
        DEVICE_STATUS_LABEL[r.status as DeviceStatus] ?? "In stock",
        vehicles.get(r.id)?.vehicleNo ?? "",
        vehicles.get(r.id)?.customerName ?? "",
      ]),
    });
  },
};
