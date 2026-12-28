import { route } from "@/lib/ds/api";
import { canManageUsers } from "@/lib/ds/permissions";
import { person, requirePhonePage } from "@/modules/ds/mobile";

/** GET /api/v1/ds/m/users/{id} — one person: role, rights, clients and fleets. */
export const GET = route({ access: canManageUsers }, async ({ user, params }) => {
  await requirePhonePage(user, "users");
  return person(user, params.id);
});
