import { ok, route } from "@/lib/api";
import { readImportRequest } from "@/lib/excel-upload";
import { requestsExcel } from "@/modules/requests";

/**
 * POST /api/v1/requests/import — uploads the Excel file (multipart: "file").
 * With `dryRun=1` it only checks the file and answers what would be added, what already exists with other values
 * (choices) and what is wrong. Without it the records are saved; `update` is a JSON list of the keys of the choices
 * whose stored values the file's values replace (the others keep their old values).
 */
export const POST = route({ roles: ["ADMIN", "DISPATCHER"], rateLimitPerMinute: 20 }, async ({ db, user, req }) => {
  const { file, dryRun, update } = await readImportRequest(req);
  if (dryRun) return ok(await requestsExcel.preview(db, user, file), "File checked.");
  return ok(await requestsExcel.import(db, user, file, update), "Requests saved.", 201);
});
