import { plainFor } from "@/lib/ds/design";
import type { DsShell } from "@/lib/ds/shell";
import { menuFor, type MenuModule } from "./modules";
import { navFor } from "./nav";
import { hasPermission, permissionForPage, type AppPermission } from "./permissions";
import type { AppRole } from "./roles";

type Person = { role: AppRole; customRoleId: string | null; permissions: readonly AppPermission[] };

/** The menu of this person. The frame draws it and the counters on the screens check themselves against it. */
export function menuOf(user: Person, ds: Pick<DsShell, "nav" | "canCreate" | "view"> | null): MenuModule[] {
  const fsm = navFor(user.role).filter((item) => {
    if (!user.customRoleId) return true;
    if (item.href === "/roles") return false;
    const permission = permissionForPage(item.href);
    return !!permission && hasPermission(user.permissions, permission);
  });
  return menuFor({
    fsm: fsm.map((n) => n.href),
    ds: ds?.nav ?? [],
    visits: !!ds?.canCreate,
  });
}

/** Office people get counters and charts on the screens; the field, gate staff and the Tech view keep plain screens. */
export const widgetsFor = (user: Pick<Person, "role">, ds: Pick<DsShell, "view"> | null) => !plainFor(user.role, ds?.view);
