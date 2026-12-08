import { route } from "@/lib/api";
import { installationsService, vehicleLookupQuerySchema } from "@/modules/installations";

/**
 * GET /api/v1/field/installations/lookup?vehicleNo= — the latest finished record of that vehicle in the technician's
 * company (data is the record's details, or null when the vehicle has none). Fills an uninstallation or tampering form.
 */
export const GET = route({ roles: ["TECHNICIAN"], query: vehicleLookupQuerySchema }, ({ db, query }) =>
  installationsService.lookupVehicle(db, query.vehicleNo),
);
