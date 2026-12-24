import { z } from "zod";
import { route } from "@/lib/ds/api";
import { chooseZohoOrg, connectZoho, disconnectZoho, ZOHO_DCS } from "@/modules/ds/integrations";

const superAdmin = (u: { role: string }) => u.role === "SUPER_ADMIN";

const body = z.union([
  z.object({
    dc: z.enum(ZOHO_DCS),
    clientId: z.string().trim().min(10, "Enter the Client ID").max(200), // ds-port: keep (Zoho OAuth client id)
    clientSecret: z.string().trim().min(10, "Enter the Client Secret").max(200),
    code: z.string().trim().min(10, "Enter the code from the Self Client").max(500),
  }),
  z.object({ orgId: z.string().trim().min(1).max(40) }),
]);

/**
 * POST /api/v1/admin/zoho/connect — connect Zoho Desk for this client: {dc, clientId, clientSecret, code} (a Self
 * Client code, scope Desk.tickets.READ,Desk.search.READ,Desk.basic.READ), or {orgId} to choose the organization when there are several.
 * Returns {connected, orgName} or {connected:false, orgs}. Secrets are stored encrypted and never returned.
 */
export const POST = route({ access: superAdmin, body, rateLimitPerMinute: 10 }, async ({ db, user, body }) =>
  "orgId" in body
    ? chooseZohoOrg(db, user.client, user.fullName, body.orgId)
    : connectZoho(db, user.client, user.fullName, body),
);

/** DELETE /api/v1/admin/zoho/connect — remove the connection saved in the portal. */
export const DELETE = route({ access: superAdmin }, async ({ db, user }) => {
  await disconnectZoho(db, user.fullName);
  return { disconnected: true };
});
