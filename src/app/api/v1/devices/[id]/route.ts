import { ok, route } from "@/lib/api";
import { devicesService, setDeviceStatusSchema } from "@/modules/devices";

/** DELETE /api/v1/devices/{id} — removes a device from the stock (for example one uploaded by mistake). */
export const DELETE = route({ roles: ["ADMIN", "DISPATCHER"] }, async ({ db, params }) => {
  await devicesService.remove(db, params.id);
  return ok(null, "Device removed from stock.");
});

/** PATCH /api/v1/devices/{id} — marks a device In stock (FREE) or FAULTY. */
export const PATCH = route({ roles: ["ADMIN", "DISPATCHER"], body: setDeviceStatusSchema }, async ({ db, params, body }) =>
  ok(await devicesService.setStatus(db, params.id, body.status), "Device updated."),
);
