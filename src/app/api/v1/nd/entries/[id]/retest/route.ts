import { ok, route } from "@/lib/api";
import { ndService } from "@/modules/nd";

/** POST /api/v1/nd/entries/{id}/retest — "Check again" after the site fixed the problem. */
export const POST = route({ roles: ["ADMIN", "DISPATCHER", "GATE_STAFF"], rateLimitPerMinute: 30 }, async ({ db, user, params }) =>
  ok(await ndService.retest(db, user, params.id), "Tested again."),
);
