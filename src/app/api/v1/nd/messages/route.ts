import { z } from "zod";
import { ok, route } from "@/lib/api";
import { BadRequestError } from "@/lib/errors";
import { ndMessageSchema, ndService } from "@/modules/nd";

const ND_ROLES = ["ADMIN", "DISPATCHER", "GATE_STAFF"] as const;

/** GET /api/v1/nd/messages?site=SKP[&after=ISO] — a plant's chat (only newer messages when `after` is given). */
export const GET = route(
  { roles: ND_ROLES, query: z.object({ site: z.string().trim().min(1).max(20), after: z.string().max(40).optional() }) },
  async ({ db, user, query }) => ndService.messages(db, user, query.site, query.after),
);

/** POST /api/v1/nd/messages — multipart: site, body, file (optional: photo, voice note or document). */
export const POST = route({ roles: ND_ROLES, rateLimitPerMinute: 120 }, async ({ db, user, req }) => {
  const form = await req.formData().catch(() => {
    throw new BadRequestError("Send the message as multipart/form-data.");
  });
  const input = ndMessageSchema.parse({ site: form.get("site") ?? "", body: form.get("body") ?? "" });
  const file = form.get("file");
  return ok(await ndService.sendMessage(db, user, input, file instanceof File && file.size > 0 ? file : undefined), "Sent.", 201);
});
