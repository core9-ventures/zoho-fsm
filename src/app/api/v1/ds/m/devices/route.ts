import { route } from "@/lib/ds/api";
import { deviceList, requirePhonePage } from "@/modules/ds/mobile";

/** GET /api/v1/ds/m/devices — the phone's devices screen (same figures as the web page). */
export const GET = route({}, async ({ user, req }) => {
  await requirePhonePage(user, "devices");
  return deviceList(user, req.nextUrl.searchParams);
});
