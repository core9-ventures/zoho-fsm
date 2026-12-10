import { route } from "@/lib/api";
import { todayStamp, xlsxResponse } from "@/lib/excel";
import { requestListQuerySchema, requestsExcel } from "@/modules/requests";

/** GET /api/v1/requests/export?status&source&priority&search — the requests as an Excel file. */
export const GET = route({ roles: ["ADMIN", "DISPATCHER"], query: requestListQuerySchema }, async ({ db, user, query }) =>
  xlsxResponse(await requestsExcel.export(db, user, query), `requests-${todayStamp()}.xlsx`),
);
