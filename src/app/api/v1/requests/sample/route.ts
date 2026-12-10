import { route } from "@/lib/api";
import { xlsxResponse } from "@/lib/excel";
import { requestsExcel } from "@/modules/requests";

/** GET /api/v1/requests/sample — the example Excel file (dummy rows) to fill and upload. */
export const GET = route({ roles: ["ADMIN", "DISPATCHER"] }, async () => xlsxResponse(await requestsExcel.sample(), "requests-sample.xlsx"));
