import { ok, route } from "@/lib/api";
import { BadRequestError } from "@/lib/errors";
import { appReleasesService, publishReleaseSchema } from "@/modules/app-releases";

/** GET /api/v1/app/releases — the current release (Super Admin). */
export const GET = route({ roles: ["SUPER_ADMIN"] }, async () => ({ release: await appReleasesService.latest() }));

/**
 * POST /api/v1/app/releases — publishes a new APK (Super Admin). Multipart: file, versionName, notes, required.
 */
export const POST = route({ roles: ["SUPER_ADMIN"], rateLimitPerMinute: 10 }, async ({ req, user }) => {
  const form = await req.formData().catch(() => {
    throw new BadRequestError("Send the file as multipart/form-data.");
  });
  const file = form.get("file");
  if (!(file instanceof File)) throw new BadRequestError("Choose the APK file.", { file: ["Choose the APK file."] });
  const input = publishReleaseSchema.parse({
    versionName: form.get("versionName"),
    notes: form.get("notes") ?? "",
    required: form.get("required") === "true",
  });
  return ok(await appReleasesService.publish(file, input, user.fullName), "App version published.", 201);
});

/** DELETE /api/v1/app/releases — stops offering the current version (Super Admin). */
export const DELETE = route({ roles: ["SUPER_ADMIN"] }, async () => {
  await appReleasesService.withdraw();
  return ok({ withdrawn: true }, "The app version is no longer offered.");
});
