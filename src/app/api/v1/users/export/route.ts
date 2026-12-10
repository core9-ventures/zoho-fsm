import { route } from "@/lib/api";
import { todayStamp, xlsxResponse } from "@/lib/excel";
import { userListQuerySchema, usersExcel } from "@/modules/users";

/** GET /api/v1/users/export?search&role&status — the staff as an Excel file (no passwords). */
export const GET = route({ roles: ["ADMIN"], query: userListQuerySchema }, async ({ db, query }) =>
  xlsxResponse(await usersExcel.export(db, query), `users-${todayStamp()}.xlsx`),
);
