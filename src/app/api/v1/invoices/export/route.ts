import { route } from "@/lib/api";
import { todayStamp, xlsxResponse } from "@/lib/excel";
import { invoiceListQuerySchema, invoicesExcel } from "@/modules/invoices";

/** GET /api/v1/invoices/export?search&status — the invoices as an Excel file. */
export const GET = route({ roles: ["ADMIN", "DISPATCHER"], query: invoiceListQuerySchema }, async ({ db, query }) =>
  xlsxResponse(await invoicesExcel.export(db, query), `invoices-${todayStamp()}.xlsx`),
);
