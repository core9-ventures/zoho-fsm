import { route } from "@/lib/ds/api";
import { serviceSummary, requirePhonePage } from "@/modules/ds/mobile";

/** GET /api/v1/ds/m/service — the phone's service screen (same figures as the web page). */
export const GET = route({}, async ({ user }) => {
  await requirePhonePage(user, "service");
  return serviceSummary(user);
});
