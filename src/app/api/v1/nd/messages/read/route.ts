import { route } from "@/lib/api";
import { ndReadSchema, ndService } from "@/modules/nd";

/** POST /api/v1/nd/messages/read — { site, ids }: the messages this user now sees on screen (Info, blue ticks). */
export const POST = route({ roles: ["ADMIN", "DISPATCHER", "GATE_STAFF"], body: ndReadSchema, rateLimitPerMinute: 120 }, async ({ db, user, body }) =>
  ndService.markRead(db, user, body.site, body.ids),
);
