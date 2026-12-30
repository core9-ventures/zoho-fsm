import { ok, route } from "@/lib/api";
import { BadRequestError } from "@/lib/errors";
import { changeRequestSchema, photoChangesService } from "@/modules/photo-changes";

/** POST /api/v1/field/photo-changes — multipart: attachmentId, reason, "file" (the new photo). It waits for an admin. */
export const POST = route({ roles: ["TECHNICIAN"], rateLimitPerMinute: 60 }, async ({ db, user, req }) => {
  const form = await req.formData().catch(() => {
    throw new BadRequestError("Send the file as multipart/form-data.");
  });
  const file = form.get("file");
  if (!(file instanceof File)) throw new BadRequestError("Choose the new photo.", { file: ["Choose the new photo."] });
  const input = changeRequestSchema.parse({ attachmentId: form.get("attachmentId"), reason: form.get("reason") });
  return ok(await photoChangesService.request(db, user, input, file), "Sent for approval.", 201);
});
