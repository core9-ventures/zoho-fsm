import { ok, route } from "@/lib/api";
import { createDeviceOptionSchema, deviceOptionsService } from "@/modules/device-options";

/**
 * GET /api/v1/device-options — the Device model and Device type lists. Everyone who fills the installation form (the
 * technician's phone too) reads the active names; the office also gets the turned-off entries with `?all=1`.
 */
export const GET = route({}, async ({ db, user, req }) => {
  if (req.nextUrl.searchParams.get("all") === "1" && (user.role === "ADMIN" || user.role === "DISPATCHER"))
    return deviceOptionsService.listAll(db, user);
  return deviceOptionsService.names(db, user);
});

/** POST /api/v1/device-options — add an entry (office). */
export const POST = route({ roles: ["ADMIN", "DISPATCHER"], body: createDeviceOptionSchema }, async ({ db, user, body }) =>
  ok(await deviceOptionsService.create(db, user, body), "Added.", 201),
);
