import { route } from "@/lib/ds/api";
import { checkWithHetu } from "@/modules/ds/integrations";

/** GET /api/v1/ds/admin/hetu/check: every client's vehicles and devices against Hetu's own device list. Changes nothing. */
export const GET = route({ access: (u) => u.role === "SUPER_ADMIN", rateLimitPerMinute: 4 }, async ({ user }) => checkWithHetu(user.client));
