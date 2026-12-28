import { ok, route } from "@/lib/ds/api";
import { canManageUsers } from "@/lib/ds/permissions";
import { requirePhonePage } from "@/modules/ds/mobile";
import { usersService } from "@/modules/ds/users";

/** POST /api/v1/ds/m/users/{id}/password — a new temporary password, shown once; they must change it at sign-in. */
export const POST = route({ access: canManageUsers }, async ({ user, params }) => {
  await requirePhonePage(user, "users");
  return ok(await usersService.resetPassword(user, params.id), "New temporary password made.");
});
