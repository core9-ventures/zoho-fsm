import { ok, route } from "@/lib/api";
import { readImportRequest } from "@/lib/excel-upload";
import { customersExcel } from "@/modules/customers";

/**
 * POST /api/v1/customers/import — uploads the customers Excel file (multipart: "file").
 * With `dryRun=1` it only checks the file and answers what would be added, what already exists with other values
 * (choices) and what is wrong. Without it the records are saved; `update` is a JSON list of the keys of the choices
 * whose stored values the file's values replace (the others keep their old values).
 */
export const POST = route({ roles: ["ADMIN", "DISPATCHER"], rateLimitPerMinute: 20 }, async ({ db, user, req }) => {
  const { file, dryRun, update } = await readImportRequest(req);
  if (dryRun) return ok(await customersExcel.preview(db, file), "File checked.");
  return ok(await customersExcel.import(db, user, file, update), "Customers saved.", 201);
});
