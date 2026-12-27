import { route } from "@/lib/ds/api";
import { BadRequestError, ForbiddenError } from "@/lib/ds/errors";
import { can, canWriteRecords } from "@/lib/ds/permissions";
import { evidenceCategory, recordsService } from "@/modules/ds/records";
import { isVisitSlot } from "@/modules/ds/records/visit-photos";
import { toDsKind } from "@/modules/ds/records/records.kind";

/**
 * POST /api/v1/records/{code}/evidence (multipart: file, category, optional slot, lat/lng).
 * `slot`: the labeled box it was taken for; a box holds one file, so a new one replaces it.
 * Needs `create` and `pics`, as in the old portal.
 */
export const POST = route({ access: canWriteRecords }, async ({ db, user, params, req }) => {
  if (!can(user, "pics")) throw new ForbiddenError("Your account cannot upload pictures.");
  const form = await req.formData();
  const file = form.get("file");
  if (!(file instanceof File)) throw new BadRequestError("Choose a file.", { file: ["Choose a file."] });
  const category = evidenceCategory.parse(form.get("category"));
  const slot = String(form.get("slot") ?? "") || null;
  if (slot && !isVisitSlot(slot)) throw new BadRequestError("Unknown photo label.", { slot: ["Unknown label."] });
  const lat = Number(form.get("lat"));
  const lng = Number(form.get("lng"));
  const gps = Number.isFinite(lat) && Number.isFinite(lng) && (lat || lng) ? { lat, lng } : null;
  const a = await recordsService.addEvidence(db, user, params.code, file, category, gps, slot);
  return { id: a.id, kind: toDsKind(a.kind), category: a.category, fileName: a.fileName };
});
