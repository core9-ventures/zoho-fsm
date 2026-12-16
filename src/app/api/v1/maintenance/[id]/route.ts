import { ok, route } from "@/lib/api";
import { maintenanceService } from "@/modules/maintenance";

/** GET /api/v1/maintenance/{id} — one maintenance plan (Admin). */
export const GET = route({ roles: ["ADMIN"] }, ({ db, params }) => maintenanceService.get(db, params.id));

/** DELETE /api/v1/maintenance/{id} — Admin; work orders it already created stay. */
export const DELETE = route({ roles: ["ADMIN"] }, async ({ db, params }) => {
  await maintenanceService.remove(db, params.id);
  return ok({ deleted: true });
});
