"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { runAction } from "@/lib/ds/action";
import type { CurrentUser } from "@/lib/ds/auth";
import { can, canWriteRecords, fieldHidden } from "@/lib/ds/permissions";
import { EV_CATS } from "@/modules/ds/fleet/derive";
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

export async function labelPictureAction(id: string, category: string) {
  return done(
    await runAction(
      { access: mayEdit, input: z.object({ id: z.string().min(1), category: z.enum(["", ...EV_CATS]) }) },
      { id, category },
      ({ db, user, input }) => picturesService.label(db, user, input.id, input.category || null),
    ),
  );
}
