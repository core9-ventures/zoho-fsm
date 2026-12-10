import { route } from "@/lib/api";
import { todayStamp, xlsxResponse } from "@/lib/excel";
import { maintenanceExcel } from "@/modules/maintenance";

/** GET /api/v1/maintenance/export — the maintenance plans as an Excel file. */
export const GET = route({ roles: ["ADMIN"] }, async ({ db }) =>
  xlsxResponse(await maintenanceExcel.export(db), `maintenance-plans-${todayStamp()}.xlsx`),
);
