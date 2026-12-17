import { route } from "@/lib/api";
import { ndService } from "@/modules/nd";

/** GET /api/v1/nd/entries/{id} — one entry with its test checks and files. */
export const GET = route({ roles: ["ADMIN", "DISPATCHER", "GATE_STAFF"] }, async ({ db, user, params }) =>
  ndService.getEntry(db, user, params.id),
);
