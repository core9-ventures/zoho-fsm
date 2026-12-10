import { route } from "@/lib/api";
import { xlsxResponse } from "@/lib/excel";
import { usersExcel } from "@/modules/users";

/** GET /api/v1/users/sample — the example Excel file (dummy rows) to fill and upload. */
export const GET = route({ roles: ["ADMIN"] }, async () => xlsxResponse(await usersExcel.sample(), "users-sample.xlsx"));
