import { route } from "@/lib/ds/api";
import { fleetList, requirePhonePage } from "@/modules/ds/mobile";

/** GET /api/v1/ds/m/fleet — the phone's fleet screen (same figures as the web page). */
export const GET = route({}, async ({ user, req }) => {
  await requirePhonePage(user, "fleet");
  return fleetList(user, req.nextUrl.searchParams);
});
