import { route } from "@/lib/api";
import { deleteRightsSchema, usersService } from "@/modules/users";

/** PUT /api/v1/users/{id}/delete-rights — { superAdmin, canDelete }: Super Admin only. */
export const PUT = route({ roles: ["ADMIN"], body: deleteRightsSchema }, ({ db, user, params, body }) =>
  usersService.setDeleteRights(db, user, params.id, body),
);
