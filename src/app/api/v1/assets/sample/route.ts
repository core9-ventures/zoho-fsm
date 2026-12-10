import { route } from "@/lib/api";
import { xlsxResponse } from "@/lib/excel";
import { assetsExcel } from "@/modules/assets";

/** GET /api/v1/assets/sample — the example Excel file (dummy rows) to fill and upload. */
export const GET = route({ roles: ["ADMIN", "DISPATCHER"] }, async () =>
  xlsxResponse(await assetsExcel.sample(), "assets-sample.xlsx"),
);
