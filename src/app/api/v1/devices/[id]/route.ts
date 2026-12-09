import { ok, route } from "@/lib/api";
import { devicesService } from "@/modules/devices";

/** DELETE /api/v1/devices/{id} — removes a device from the stock (for example one uploaded by mistake). */
export const DELETE = route({ roles: ["ADMIN", "DISPATCHER"] }, async ({ db, params }) => {
  await devicesService.remove(db, params.id);
  return ok(null, "Device removed from stock.");
});
