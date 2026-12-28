import { route } from "@/lib/ds/api";
import { reportList, requirePhonePage } from "@/modules/ds/mobile";

/** GET /api/v1/ds/m/reports — the phone's reports screen (same figures as the web page). */
export const GET = route({}, async ({ user }) => {
  await requirePhonePage(user, "reports");
  return reportList();
});
