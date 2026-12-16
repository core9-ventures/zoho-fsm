import { publicRoute } from "@/lib/api";
import { NotFoundError } from "@/lib/errors";
import { appReleasesService } from "@/modules/app-releases";

export const dynamic = "force-dynamic";

/** GET /api/v1/app/download — the newest Android APK (no sign-in; Android only accepts it when signed with our key). */
export const GET = publicRoute({ rateLimitPerMinute: 20 }, async () => {
  const file = await appReleasesService.open();
  if (!file) throw new NotFoundError("App release");
  return new Response(file.stream, {
    headers: {
      "content-type": "application/vnd.android.package-archive",
      "content-length": String(file.size),
      "content-disposition": `attachment; filename="${file.fileName}"`,
      "cache-control": "no-store",
    },
  });
});
