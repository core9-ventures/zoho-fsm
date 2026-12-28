import { publicRoute } from "@/lib/ds/api";
import { getCurrentUser as getFsmUser } from "@/lib/auth";
import { getCurrentUser } from "@/lib/ds/auth";
import { UnauthorizedError } from "@/lib/ds/errors";
import { me } from "@/modules/ds/mobile";

/**
 * GET /api/v1/ds/m/me — the phone's DriveSense menu: clients, fleets, pages and rights (headers X-Ds-Client,
 * X-Ds-Fleet). null for someone signed in with no DriveSense access: the app then leaves DriveSense out of its menu
 * (a 401 here would sign them out of the app).
 */
export const GET = publicRoute({}, async () => {
  if (!(await getFsmUser())) throw new UnauthorizedError();
  const user = await getCurrentUser();
  return user ? me(user) : null;
});
