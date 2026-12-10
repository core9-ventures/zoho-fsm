import { route } from "@/lib/api";
import { todayStamp, xlsxResponse } from "@/lib/excel";
import { deviceListQuerySchema, devicesExcel } from "@/modules/devices";

/** GET /api/v1/devices/export?search&status — the device stock as an Excel file. */
export const GET = route({ roles: ["ADMIN", "DISPATCHER"], query: deviceListQuerySchema }, async ({ db, query }) =>
  xlsxResponse(await devicesExcel.export(db, query), `device-stock-${todayStamp()}.xlsx`),
);
