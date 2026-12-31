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
    if (item.href === "/roles" || item.href === "/settings/connections" || item.href === "/settings/live" || item.href === "/settings/emails") return false;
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

/** ND is Nestlé's own service, with a tab of its own next to the clients. */
export const ND_CLIENT = "ne";
export const ND_TAB = "nd";
const onNd = (pathname: string) => pathname.startsWith("/nd/");

/** The ND tab, for the office with Nestlé; null for anyone else. It opens Nestlé's data, on the ND home page. */
export function ndTabOf(menu: MenuModule[], ds: Pick<DsShell, "clients"> | null) {
  const nestle = ds?.clients.find((c) => c.key === ND_CLIENT);
  if (!nestle || !menu.some((m) => m.key === "nd-home")) return null;
  return { id: ND_TAB, key: ND_TAB, name: "Nestlé ND", tag: "ND", clientId: nestle.id, home: "/nd/home" };
}

/** The tab a page belongs to: ND, or the open client. */
export const tabOnScreen = (nd: ReturnType<typeof ndTabOf>, customerId: string, pathname: string) => (nd && onNd(pathname) ? ND_TAB : customerId);

/** The ND tab has the ND screens only, and a client has all the others. Settings are in both. Without an ND tab the menu stays whole. */
export function menuOfClient(menu: MenuModule[], ds: Pick<DsShell, "clients"> | null, pathname: string): MenuModule[] {
  if (!ndTabOf(menu, ds)) return menu;
  return menu.filter((m) => m.key === "settings" || m.key.startsWith("nd-") === onNd(pathname));
}

/** Office people get counters and charts on the screens; the field, gate staff and the Tech view keep plain screens. */
export const widgetsFor = (user: Pick<Person, "role">, ds: Pick<DsShell, "view"> | null) => !plainFor(user.role, ds?.view);
