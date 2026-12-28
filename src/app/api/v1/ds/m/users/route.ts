import { route } from "@/lib/ds/api";
import { canManageUsers } from "@/lib/ds/permissions";
import { requirePhonePage, users } from "@/modules/ds/mobile";

/** GET /api/v1/ds/m/users?search&active=0 — the people of the DriveSense Users page. */
export const GET = route({ access: canManageUsers }, async ({ user, req }) => {
  await requirePhonePage(user, "users");
  return users(user, req.nextUrl.searchParams);
});
