import { route } from "@/lib/api";
import { todayStamp, xlsxResponse } from "@/lib/excel";
import { estimateListQuerySchema, estimatesExcel } from "@/modules/estimates";

/** GET /api/v1/estimates/export?search&status — the estimates as an Excel file. */
export const GET = route({ roles: ["ADMIN", "DISPATCHER"], query: estimateListQuerySchema }, async ({ db, query }) =>
  xlsxResponse(await estimatesExcel.export(db, query), `estimates-${todayStamp()}.xlsx`),
);
