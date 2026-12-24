/** Who may manage whom on the Users page. Pure. */
import { effectivePerms, type Perm } from "@/lib/ds/permissions";
import type { AppRole } from "@/lib/ds/roles";

const RANK: Record<AppRole, number> = { VIEWER: 0, STANDARD_USER: 1, MASTER_ADMIN: 2, SUPER_ADMIN: 3 };

type Manager = {
  role: AppRole;
  perms: readonly Perm[];
  transporters: readonly string[];
  hiddenFields: readonly string[];
};
type Person = {
  role: AppRole;
  perms: readonly string[];
  permsCustom: boolean;
  transporters: readonly string[];
  hiddenFields: readonly string[];
};

/**
 * A Super Admin manages everyone. Anyone else with the `users` permission reaches only people with no more access than
 * their own, so nobody can reset a Super Admin's password or give themselves (or a friend) more than they have.
 */
export function withinReach(m: Manager, p: Person): boolean {
  if (m.role === "SUPER_ADMIN") return true;
  if (RANK[p.role] > RANK[m.role]) return false;
  if (effectivePerms(p.role, p.perms, p.permsCustom).some((x) => !m.perms.includes(x))) return false;
  if (m.transporters.length && !(p.transporters.length && p.transporters.every((t) => m.transporters.includes(t))))
    return false;
  return m.hiddenFields.every((f) => p.hiddenFields.includes(f));
}
