import { route } from "@/lib/ds/api";
import { integrationStatus, syncZoho } from "@/modules/ds/integrations";

const superAdmin = (u: { role: string }) => u.role === "SUPER_ADMIN";

/** GET /api/v1/admin/zoho — whether Zoho Desk is connected, and the last sync. */
export const GET = route({ access: superAdmin }, async ({ db, user }) => (await integrationStatus(db, user.client.key)).zoho);

/** POST /api/v1/admin/zoho — check Zoho Desk for new tampering tickets now; returns {added, updated, plates}. */
export const POST = route({ access: superAdmin, rateLimitPerMinute: 6 }, async ({ db, user }) =>
  syncZoho(db, user.client),
);
