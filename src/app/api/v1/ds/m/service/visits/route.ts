import { route } from "@/lib/ds/api";
import { serviceVisits, requirePhonePage } from "@/modules/ds/mobile";

/** GET /api/v1/ds/m/service/visits — the phone's service screen (same figures as the web page). */
export const GET = route({}, async ({ user, req }) => {
  await requirePhonePage(user, "service");
  return serviceVisits(user, req.nextUrl.searchParams);
});
