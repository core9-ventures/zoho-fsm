import { route } from "@/lib/api";
import { todayStamp, xlsxResponse } from "@/lib/excel";
import { catalogExcel, serviceItemListQuerySchema } from "@/modules/catalog";

/** GET /api/v1/service-items/export?search&type&status&stock — the price list as an Excel file. */
export const GET = route({ roles: ["ADMIN"], query: serviceItemListQuerySchema }, async ({ db, query }) =>
  xlsxResponse(await catalogExcel.export(db, query), `catalog-${todayStamp()}.xlsx`),
);
