import { ok, route } from "@/lib/api";
import { BadRequestError } from "@/lib/errors";
import { devicesService } from "@/modules/devices";

/**
 * POST /api/v1/devices/import — uploads the device stock Excel file (multipart: "file").
 * With `dryRun=1` it only checks the file and answers what would be added, what is already in stock with other values
 * (conflicts) and what is wrong. Without it the devices are saved; `update` is a JSON list of the Device IDs of the
 * conflicts whose stored values the file's values replace (the others keep their old values).
 */
export const POST = route({ roles: ["ADMIN", "DISPATCHER"], rateLimitPerMinute: 20 }, async ({ db, user, req }) => {
  const form = await req.formData().catch(() => {
    throw new BadRequestError("Send the file as multipart/form-data.");
  });
  const file = form.get("file");
  if (!(file instanceof File)) throw new BadRequestError("Choose a file to upload.", { file: ["Choose a file."] });
  if (form.get("dryRun") === "1") return ok(await devicesService.preview(db, file), "File checked.");

  let update: string[] = [];
  const raw = form.get("update");
  if (typeof raw === "string" && raw) {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) update = parsed.filter((x): x is string => typeof x === "string");
    } catch {
      throw new BadRequestError("The list of devices to update is not valid.");
    }
  }
  return ok(await devicesService.import(db, user, file, update), "Devices saved.", 201);
});
