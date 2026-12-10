import { route } from "@/lib/api";
import { todayStamp, xlsxResponse } from "@/lib/excel";
import { installationListQuerySchema, installationsExcel } from "@/modules/installations";

/** GET /api/v1/installations/export?search&kind&status&customerId&from&to — the records as an Excel file. */
export const GET = route(
  { roles: ["ADMIN", "DISPATCHER"], query: installationListQuerySchema },
  async ({ db, user, query }) => xlsxResponse(await installationsExcel.export(db, user, query), `installations-${todayStamp()}.xlsx`),
);
