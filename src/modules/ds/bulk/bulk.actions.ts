"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { runAction } from "@/lib/ds/action";
import { canWriteRecords } from "@/lib/ds/permissions";
import { AREAS, type Area } from "./bulk.rules";
import { preview, runImport } from "./bulk.service";

const input = z.object({ area: z.enum(AREAS as [Area, ...Area[]]), file: z.instanceof(File) });

/** Check the file and show what would be imported (nothing is written). */
export async function previewImportAction(form: FormData) {
  return runAction(
    { access: canWriteRecords, input },
    { area: form.get("area"), file: form.get("file") },
    async ({ user, input }) => {
      const { checked } = await preview(user, input.area, input.file);
      return {
        counts: {
          Valid: checked.filter((c) => c.status === "Valid").length,
          Duplicate: checked.filter((c) => c.status === "Duplicate").length,
          Error: checked.filter((c) => c.status === "Error").length,
        },
        rows: checked.slice(0, 300).map((c) => ({ row: c.row, status: c.status, issues: c.issues })),
        problems: checked
          .filter((c) => c.status !== "Valid")
          .map((c) => ({ row: c.row._row, status: c.status, issues: c.issues.join("; ") })),
      };
    },
  );
}

/** Import the valid rows (legacy: needs write access). */
export async function runImportAction(form: FormData) {
  const res = await runAction(
    { access: canWriteRecords, input },
    { area: form.get("area"), file: form.get("file") },
    ({ user, input }) => runImport(user, input.area, input.file),
  );
  revalidatePath("/ds", "layout");
  return res;
}
