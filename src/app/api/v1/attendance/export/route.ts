import { route } from "@/lib/api";
import { xlsxResponse } from "@/lib/excel";
import { attendanceService, exportSchema } from "@/modules/attendance";

/** GET /api/v1/attendance/export?from&to — the entries of these days as an Excel file. */
export const GET = route({ roles: ["ADMIN", "DISPATCHER"], query: exportSchema }, async ({ db, user, query }) =>
  xlsxResponse(await attendanceService.excel(db, user, query.from, query.to), `attendance-${query.from}-to-${query.to}.xlsx`),
);
