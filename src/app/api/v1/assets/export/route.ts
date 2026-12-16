import { z } from "zod";
import { route } from "@/lib/api";
import { todayStamp, xlsxResponse } from "@/lib/excel";
import { ASSET_STATUSES, WARRANTY_STATES, assetsExcel } from "@/modules/assets";
import { companiesService } from "@/modules/companies";
import { dateRangeFields } from "@/lib/date-range";

const query = z.object({
  search: z.string().trim().max(200).optional(),
  status: z.enum(ASSET_STATUSES).optional().catch(undefined),
  warranty: z.enum(WARRANTY_STATES).optional().catch(undefined),
  customerId: z.string().min(1).max(40).optional().catch(undefined),
  ...dateRangeFields,
});

/** GET /api/v1/assets/export?search&status&warranty&customerId — the assets as an Excel file. */
export const GET = route({ roles: ["ADMIN", "DISPATCHER"], query }, async ({ db, user, query }) => {
  const { timeZone } = await companiesService.getSettings(db, user);
  return xlsxResponse(await assetsExcel.export(db, query, timeZone), `assets-${todayStamp()}.xlsx`);
});
