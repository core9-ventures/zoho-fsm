import { route } from "@/lib/ds/api";
import { report, requirePhonePage } from "@/modules/ds/mobile";

/** GET /api/v1/ds/m/reports/{key} — one report as a table (the file comes from /api/v1/ds/reports/{key}). */
export const GET = route({}, async ({ user, params }) => {
  await requirePhonePage(user, "reports");
  return report(user, params.key);
});
