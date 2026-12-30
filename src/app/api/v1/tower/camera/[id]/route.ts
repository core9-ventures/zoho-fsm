import { route } from "@/lib/api";
import { cameraService } from "@/modules/tower";

/** GET /api/v1/tower/camera/{id}: the picture the camera bot judged. */
export const GET = route({ roles: ["ADMIN", "DISPATCHER"] }, async ({ db, params }) => {
  const data = await cameraService.picture(db, params.id);
  return new Response(new Uint8Array(data), {
    headers: {
      "Content-Type": "image/jpeg",
      "Content-Length": String(data.length),
      "Cache-Control": "private, no-cache",
      "Content-Security-Policy": "default-src 'none'; sandbox",
    },
  });
});
