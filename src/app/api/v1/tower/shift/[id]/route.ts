import { route } from "@/lib/api";
import { shiftService } from "@/modules/tower";

/** GET /api/v1/tower/shift/{id}: the driver picture of one stretch of driving. */
export const GET = route({ roles: ["ADMIN", "DISPATCHER"] }, async ({ db, params }) => {
  const data = await shiftService.picture(db, params.id);
  return new Response(new Uint8Array(data), {
    headers: {
      "Content-Type": "image/jpeg",
      "Content-Length": String(data.length),
      "Cache-Control": "private, no-store",
      "Content-Security-Policy": "default-src 'none'; sandbox",
    },
  });
});