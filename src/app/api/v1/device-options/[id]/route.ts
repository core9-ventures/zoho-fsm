import { route } from "@/lib/api";
import { deviceOptionPatchSchema, deviceOptionsService } from "@/modules/device-options";

/** PATCH /api/v1/device-options/:id — rename an entry or turn it off or on (office). */
export const PATCH = route({ roles: ["ADMIN", "DISPATCHER"], body: deviceOptionPatchSchema }, async ({ db, params, body }) =>
  deviceOptionsService.update(db, { ...body, id: params.id }),
);
