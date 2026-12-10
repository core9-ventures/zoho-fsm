import { route } from "@/lib/api";
import { todayStamp, xlsxResponse } from "@/lib/excel";
import { workOrderListQuerySchema, workOrdersExcel } from "@/modules/work-orders";

/** GET /api/v1/work-orders/export?search&status&priority&customerId&sortBy&sortDir — the work orders as an Excel file. */
export const GET = route({ roles: ["ADMIN", "DISPATCHER"], query: workOrderListQuerySchema }, async ({ db, query }) =>
  xlsxResponse(await workOrdersExcel.export(db, query), `work-orders-${todayStamp()}.xlsx`),
);
