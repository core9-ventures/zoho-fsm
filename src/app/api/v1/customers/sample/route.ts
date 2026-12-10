import { route } from "@/lib/api";
import { xlsxResponse } from "@/lib/excel";
import { customersExcel } from "@/modules/customers";

/** GET /api/v1/customers/sample — the example Excel file (dummy rows) to fill and upload. */
export const GET = route({ roles: ["ADMIN", "DISPATCHER"] }, async () =>
  xlsxResponse(await customersExcel.sample(), "customers-sample.xlsx"),
);
