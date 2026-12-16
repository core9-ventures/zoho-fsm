import { z } from "zod";
import { route } from "@/lib/api";
import { todayStamp, xlsxResponse } from "@/lib/excel";
import { CUSTOMER_TYPES, customersExcel } from "@/modules/customers";
import { dateRangeFields } from "@/lib/date-range";

const query = z.object({
  search: z.string().trim().max(200).optional(),
  type: z.enum(CUSTOMER_TYPES).optional().catch(undefined),
  ...dateRangeFields,
});

/** GET /api/v1/customers/export?search&type — the customers (one row per site) as an Excel file. */
export const GET = route({ roles: ["ADMIN", "DISPATCHER"], query }, async ({ db, query }) =>
  xlsxResponse(await customersExcel.export(db, query), `customers-${todayStamp()}.xlsx`),
);
