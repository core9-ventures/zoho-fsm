import { route } from "@/lib/ds/api";
import { BadRequestError } from "@/lib/ds/errors";
import { evidenceCategory } from "@/modules/ds/records";
import { canUploadOldPictures, oldPicturesService } from "@/modules/ds/pictures/old-pictures.service";

/**
 * POST /api/v1/ds/pictures/old (multipart: file, path, optional vid and category): one picture for a vehicle. The page sends them one by one, so
 * a large folder never hits an upload limit and one bad picture stops nothing.
 */
export const POST = route({ access: canUploadOldPictures }, async ({ db, user, req }) => {
  const form = await req.formData();
  const file = form.get("file");
  const path = String(form.get("path") ?? "").slice(0, 1000);
  if (!(file instanceof File) || !path) throw new BadRequestError("Choose a file.", { file: ["Choose a file."] });
  const category = String(form.get("category") ?? "");
  return oldPicturesService.add(db, user, path, file, {
    vid: String(form.get("vid") ?? "").slice(0, 40) || undefined,
    category: category ? evidenceCategory.parse(category) : undefined,
  });
});
