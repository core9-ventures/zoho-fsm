import { z } from "zod";
import { route } from "@/lib/api";
import { LIVE_CAMERAS, openLiveVideo } from "@/modules/tower";

export const dynamic = "force-dynamic";

const query = z.object({
  channel: z.coerce.number().refine((n) => LIVE_CAMERAS.some((c) => c.channel === n), "Choose one of the cameras."),
});

/** GET /api/v1/tower/live/{vehicleId}?channel=1: the live video (FLV) of one camera, until it is closed or its time is up. */
export const GET = route({ roles: ["ADMIN", "DISPATCHER"], query }, async ({ req, db, user, params, query }) => {
  const video = await openLiveVideo(db, user, params.id, query.channel, req.signal);
  return new Response(video, {
    headers: {
      "Content-Type": "video/x-flv",
      "Cache-Control": "no-store",
      // nginx passes the video on at once instead of collecting it first.
      "X-Accel-Buffering": "no",
    },
  });
});

/** Without this, Next.js answers HEAD with GET, which would open a video that nobody watches. */
export const HEAD = () => new Response(null, { status: 405, headers: { Allow: "GET" } });
