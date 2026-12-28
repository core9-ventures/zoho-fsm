import { route } from "@/lib/ds/api";
import { inventory, requirePhonePage } from "@/modules/ds/mobile";

/** GET /api/v1/ds/m/inventory — the phone's inventory screen (same figures as the web page). */
export const GET = route({}, async ({ user }) => {
  await requirePhonePage(user, "inventory");
  return inventory(user);
});
