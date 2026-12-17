"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { runAction } from "@/lib/action";
import { ndTestConfigSchema } from "./nd.schema";
import { ndService } from "./nd.service";

/** Admin saves the ND test settings (which checks run, names, limits, fixes, tries). */
export async function saveNdTestConfigAction(input: unknown) {
  const res = await runAction({ roles: ["ADMIN"], permission: "nd:edit", input: ndTestConfigSchema }, input, ({ db, user, input }) =>
    ndService.saveTestConfig(db, user, input),
  );
  if (res.ok) revalidatePath("/nd/settings");
  return res;
}

/** Admin puts the ND test settings back to the defaults. */
export async function resetNdTestConfigAction() {
  const res = await runAction({ roles: ["ADMIN"], permission: "nd:edit", input: z.object({}).optional() }, undefined, ({ db, user }) =>
    ndService.resetTestConfig(db, user),
  );
  if (res.ok) revalidatePath("/nd/settings");
  return res;
}
