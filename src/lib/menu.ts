import { plainFor } from "@/lib/ds/design";
import type { DsShell } from "@/lib/ds/shell";
import { menuFor, type MenuModule } from "./modules";
import { navFor } from "./nav";
import { hasPermission, permissionForPage, type AppPermission } from "./permissions";
import { HOME_ROLES, type AppRole } from "./roles";

type Person = { role: AppRole; customRoleId: string | null; permissions: readonly AppPermission[] };

/** The menu of this person. The frame draws it and the counters on the screens check themselves against it. */
export function menuOf(user: Person, ds: (Pick<DsShell, "nav" | "canCreate" | "view"> & { customer?: boolean; field?: boolean }) | null): MenuModule[] {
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
    home: HOME_ROLES.includes(user.role),
    customer: ds?.customer,
    field: ds?.field,
    ndTech: user.role === "GATE_STAFF",
  });
}

/** ND is Nestlé's own service: with another client open it is left out, unless one of its pages is on screen. */
export const ND_CLIENT = "ne";
export function menuOfClient(menu: MenuModule[], ds: Pick<DsShell, "clients" | "customerId"> | null, pathname: string): MenuModule[] {
  const open = ds?.clients.find((c) => c.id === ds.customerId);
  const elsewhere = open && open.key !== ND_CLIENT && ds?.clients.some((c) => c.key === ND_CLIENT);
  return elsewhere && !pathname.startsWith("/nd/") ? menu.filter((m) => !m.key.startsWith("nd-")) : menu;
}

/** Office people get counters and charts on the screens; the field, gate staff and the Tech view keep plain screens. */
export const widgetsFor = (user: Pick<Person, "role">, ds: Pick<DsShell, "view"> | null) => !plainFor(user.role, ds?.view);
