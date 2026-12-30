import type { DsShell } from "@/lib/ds/shell";
import type { Right } from "./guides";
import type { AppPermission } from "./permissions";
import { isTopAdmin } from "./roles";

type Person = { role: string; customRoleId: string | null; permissions: readonly AppPermission[] };

/** Built-in roles hold every office right, except these: only an Admin has them. */
const ADMIN_ONLY: readonly Right[] = ["users:create"];

/**
 * May this person do what a task asks for? It only decides which tasks Help shows; every action checks the rights itself.
 */
export function mayDo(user: Person, ds: Pick<DsShell, "canCreate"> | null): (right: Right) => boolean {
  return (right) => {
    if (right === "top") return isTopAdmin(user);
    if (right === "visits") return !!ds?.canCreate;
    if (user.customRoleId) return user.permissions.includes(right);
    return user.role === "ADMIN" || user.role === "SUPER_ADMIN" || (user.role === "DISPATCHER" && !ADMIN_ONLY.includes(right));
  };
}
