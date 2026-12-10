import "server-only";
import type { NextRequest } from "next/server";
import { BadRequestError } from "./errors";

/** Reads an import request: the file, whether it is only a check (`dryRun=1`) and the keys the office chose to update. */
export async function readImportRequest(req: NextRequest) {
  const form = await req.formData().catch(() => {
    throw new BadRequestError("Send the file as multipart/form-data.");
  });
  const file = form.get("file");
  if (!(file instanceof File)) throw new BadRequestError("Choose a file to upload.", { file: ["Choose a file."] });
  let update: string[] = [];
  const raw = form.get("update");
  if (typeof raw === "string" && raw) {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) update = parsed.filter((x): x is string => typeof x === "string");
    } catch {
      throw new BadRequestError("The list of records to update is not valid.");
    }
  }
  return { file, dryRun: form.get("dryRun") === "1", update };
}
