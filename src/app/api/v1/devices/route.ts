import { route } from "@/lib/api";
import { deviceListQuerySchema, devicesService } from "@/modules/devices";

/** GET /api/v1/devices — the device stock of the company (office), newest first. */
export const GET = route({ roles: ["ADMIN", "DISPATCHER"], query: deviceListQuerySchema }, ({ db, query }) =>
  devicesService.list(db, query),
);
