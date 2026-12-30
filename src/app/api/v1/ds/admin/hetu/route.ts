import { route } from "@/lib/ds/api";
import { BadRequestError } from "@/lib/ds/errors";
import { integrationStatus, runHetuSync } from "@/modules/ds/integrations";

const superAdmin = (u: { role: string }) => u.role === "SUPER_ADMIN";

/** GET /api/v1/ds/admin/hetu — whether the Hetu link is set up, and the last sync. */
export const GET = route({ access: superAdmin }, async ({ db, user }) => (await integrationStatus(db, user.client.key)).hetu);

/** POST /api/v1/ds/admin/hetu — read Hetu's vehicle list now and bring the fleet up to date; returns the summary. */
export const POST = route({ access: superAdmin, rateLimitPerMinute: 4 }, async () => {
  const r = await runHetuSync();
  if (!r) throw new BadRequestError("The Hetu link is not set up yet. Enter the login under Settings, Connections.");
  return r;
});
