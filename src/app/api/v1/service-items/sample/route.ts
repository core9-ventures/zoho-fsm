import { route } from "@/lib/api";
import { xlsxResponse } from "@/lib/excel";
import { catalogExcel } from "@/modules/catalog";

/** GET /api/v1/service-items/sample — the example Excel file (dummy rows) to fill and upload. */
export const GET = route({ roles: ["ADMIN"] }, async () => xlsxResponse(await catalogExcel.sample(), "service-items-sample.xlsx"));
