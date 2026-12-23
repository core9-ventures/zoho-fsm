import { ok, route } from "@/lib/api";
import { ndService } from "@/modules/nd";

const ND_ROLES = ["ADMIN", "DISPATCHER", "GATE_STAFF"] as const;

/** GET /api/v1/nd/messages/{id} — Info: who read the message and when. */
export const GET = route({ roles: ND_ROLES }, async ({ db, user, params }) => ndService.messageInfo(db, user, params.id));

/** DELETE /api/v1/nd/messages/{id} — delete for everyone (own message within the time limit, or Admin). */
export const DELETE = route({ roles: ND_ROLES, rateLimitPerMinute: 30 }, async ({ db, user, params }) =>
  ok(await ndService.deleteMessage(db, user, params.id), "Message deleted."),
);
