import { publicRoute } from "@/lib/ds/api";
import { accessRequestSchema, accessService } from "@/modules/ds/access";

/**
 * POST /api/v1/ds/access-requests — ask for a login (no sign-in needed). Administrators see it under /ds/users › Access
 * requests. Always answers the same way, so it cannot be used to find out who has a login. 5 per minute per IP.
 */
export const POST = publicRoute({ body: accessRequestSchema, rateLimitPerMinute: 5 }, async ({ body }) => {
  await accessService.requestAccess(body);
  return { received: true };
});
