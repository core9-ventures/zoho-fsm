import { route } from "@/lib/ds/api";
import { dashboard, requirePhonePage } from "@/modules/ds/mobile";

/** GET /api/v1/ds/m/dashboard — the phone's dashboard screen (same figures as the web page). */
export const GET = route({}, async ({ user }) => {
  await requirePhonePage(user, "dashboard");
  return dashboard(user);
});
