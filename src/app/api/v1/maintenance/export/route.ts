import { z } from "zod";
import { route } from "@/lib/api";
import { dateRangeFields } from "@/lib/date-range";
import { todayStamp, xlsxResponse } from "@/lib/excel";
import { maintenanceExcel } from "@/modules/maintenance";

/** GET /api/v1/maintenance/export?from=&to= — the maintenance plans (next due in the range) as an Excel file. */
export const GET = route({ roles: ["ADMIN"], query: z.object(dateRangeFields) }, async ({ db, query }) =>
  xlsxResponse(await maintenanceExcel.export(db, query), `maintenance-plans-${todayStamp()}.xlsx`),
);
