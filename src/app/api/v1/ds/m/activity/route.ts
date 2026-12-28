import { route } from "@/lib/ds/api";
import { activity, requirePhonePage } from "@/modules/ds/mobile";

/** GET /api/v1/ds/m/activity — the phone's activity screen (same figures as the web page). */
export const GET = route({}, async ({ user, req }) => {
  await requirePhonePage(user, "activity");
  return activity(user, req.nextUrl.searchParams);
});
