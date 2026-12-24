"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { runAction } from "@/lib/ds/action";
import { driveSenseUpload } from "./importer.service";

const input = z.object({ files: z.array(z.instanceof(File)), apply: z.boolean() });
const superAdmin = (u: { role: string }) => u.role === "SUPER_ADMIN";

/** Admin › DriveSense files: check the files (apply "0") or load them (apply "1"). Super Admin only. */
export async function driveSenseUploadAction(form: FormData) {
  const res = await runAction(
    { access: superAdmin, input },
    { files: form.getAll("files"), apply: form.get("apply") === "1" },
    ({ user, input }) => driveSenseUpload(user, input.files, input.apply),
  );
  if (res.ok && res.data.applied) revalidatePath("/ds", "layout");
  return res;
}
