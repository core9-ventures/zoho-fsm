"use server";

import { revalidatePath } from "next/cache";
import type { z } from "zod";
import { decideSchema } from "./photo-changes.schema";
import { photoChangesService } from "./photo-changes.service";
import { runAction } from "@/lib/action";

/** An admin approves or refuses a picture change (the service allows super admins only). */
export async function decidePhotoChangeAction(input: z.input<typeof decideSchema>) {
  const res = await runAction({ roles: ["ADMIN"], permission: "installations:edit", input: decideSchema }, input, ({ db, user, input }) =>
    photoChangesService.decide(db, user, input),
  );
  if (res.ok) revalidatePath("/installations", "layout");
  return res;
}
