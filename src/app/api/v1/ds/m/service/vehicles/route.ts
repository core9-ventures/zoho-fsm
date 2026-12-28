import { route } from "@/lib/ds/api";
import { serviceVehicles, requirePhonePage } from "@/modules/ds/mobile";

/** GET /api/v1/ds/m/service/vehicles — the phone's service screen (same figures as the web page). */
export const GET = route({}, async ({ user, req }) => {
  await requirePhonePage(user, "service");
  return serviceVehicles(user, req.nextUrl.searchParams);
});
