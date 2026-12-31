"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { runAction } from "@/lib/ds/action";
import type { CurrentUser } from "@/lib/ds/auth";
import { can, canWriteRecords, fieldHidden } from "@/lib/ds/permissions";
import { EV_CATS } from "@/modules/ds/fleet/derive";
import { MAX_OLD_PICTURES } from "./old-pictures.rules";
import { canUploadOldPictures, oldPicturesService } from "./old-pictures.service";
import { picturesService } from "./pictures.service";

const mayEdit = (u: CurrentUser) => can(u, "pics") && canWriteRecords(u) && !fieldHidden(u, "pics");
const done = <T>(r: T) => {
  revalidatePath("/ds", "layout");
  return r;
};

export async function turnPictureAction(id: string, turn: 90 | 180 | 270) {
  return done(
    await runAction(
      {
        access: mayEdit,
        input: z.object({ id: z.string().min(1), turn: z.union([z.literal(90), z.literal(180), z.literal(270)]) }),
      },
      { id, turn },
      ({ db, user, input }) => picturesService.turn(db, user, input.id, input.turn),
    ),
  );
}

const planSchema = z.object({
  files: z.array(z.object({ path: z.string().min(1).max(1000), size: z.number().int().min(0) })).min(1).max(MAX_OLD_PICTURES),
  vehicle: z.string().min(1).max(40).optional(),
});

/** Reads the names of dropped pictures and folders. Nothing is stored yet. */
export async function planOldPicturesAction(files: { path: string; size: number }[], vehicle?: string) {
  return runAction({ access: canUploadOldPictures, input: planSchema }, { files, vehicle }, ({ db, user, input }) => oldPicturesService.plan(db, user, input.files, input.vehicle));
}

/** Takes a picture off its vehicle. Pictures of a visit are removed on the visit. */
export async function removePictureAction(id: string, reason: string) {
  return done(
    await runAction(
      { access: canUploadOldPictures, input: z.object({ id: z.string().min(1), reason: z.string().trim().min(4, "Enter a reason").max(1000) }) },
      { id, reason },
      ({ db, user, input }) => picturesService.remove(db, user, input.id, input.reason),
    ),
  );
}

export async function labelPictureAction(id: string, category: string) {
  return done(
    await runAction(
      { access: mayEdit, input: z.object({ id: z.string().min(1), category: z.enum(["", ...EV_CATS]) }) },
      { id, category },
      ({ db, user, input }) => picturesService.label(db, user, input.id, input.category || null),
    ),
  );
}
