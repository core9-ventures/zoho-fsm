import "server-only";
import { cookies } from "next/headers";
import { dbFor, getCurrentUser, type CurrentUser } from "./auth";
import type { FleetTree } from "./fleet-types";
import { getLayout } from "./layout-settings";
import { applyLayout, DISPATCH_MENU, FIELD_MENU, hrefOf, NAV, SUPPORT_MENU, TECH_ONLY, type NavItem } from "./nav";
import { can, canWriteRecords, pageAllowed } from "./permissions";
import { supportStaff } from "./role-titles";
import { canSwitchView, isAdminRole, isCustomer, VIEW_COOKIE, viewProfile, type AppRole, type View } from "./roles";
import type { NavIcon } from "./nav";

/** A DriveSense menu item as FSM's sidebar shows it (serializable). */
export type DsNavLink = { key: string; href: string; label: string; icon: NavIcon };

/** What FSM's one shell needs to show DriveSense: its menu group and its top-bar controls. */
export type DsShell = {
  nav: DsNavLink[];
  clients: { id: string; key: string; name: string }[];
  customerId: string;
  userId: string;
  fleets: FleetTree;
  fleet: string[];
  /** The admin's view (Tech or Admin); null for people who cannot switch. */
  view: View | null;
  canCreate: boolean;
  /** May download data (the "Export data" right). */
  canExport: boolean;
  /** May add a client (Admin › Clients). */
  addsClients: boolean;
  /** One of the client's own people: the short customer menu. */
  customer: boolean;
  /** A technician (or an admin looking at their view): only My work and Log a visit, and a plain top bar. */
  field: boolean;
  /** Core9's own technician: their phone's place goes to the live map, as in the technician app. */
  sharesPlace: boolean;
  /** Where the phone bar's Home goes. */
  home: string;
};

const isDispatcher = (user: { fsm: { role: string } }) => user.fsm.role === "DISPATCHER";

/** The short menu per kind of person: the tech view two items, the admin view all but those of the tech view. */
function menuFor(
  user: { role: AppRole; roleTitle?: string | null; fsm: { role: string } } & Parameters<typeof canWriteRecords>[0],
  view: string | undefined,
  key: string,
) {
  if (supportStaff(user.roleTitle) && !isAdminRole(user.role)) return SUPPORT_MENU.includes(key);
  const profile = viewProfile(user.role, view);
  if (profile === "field") return (isDispatcher(user) ? DISPATCH_MENU : FIELD_MENU).includes(key) && (key !== "visit" || canWriteRecords(user));
  if (TECH_ONLY.includes(key)) return profile !== "admin" && canWriteRecords(user);
  return true;
}

/** The pages this person may open, in the client's menu order (Admin › Layout), for their current view. */
export async function dsMenu(user: CurrentUser): Promise<{ nav: NavItem[]; hidden: string[] }> {
  const layout = await getLayout(dbFor(user));
  const hidden = layout._hidden ?? [];
  const view = (await cookies()).get(VIEW_COOKIE)?.value;
  const nav = applyLayout(NAV, layout)
    .filter((n) => pageAllowed(user, n.key, hidden))
    .filter((n) => menuFor(user, view, n.key));
  return { nav, hidden };
}

/**
 * DriveSense for FSM's shell, or null when this person has no DriveSense access (no client ticked, or no role).
 * `merged`: DriveSense pages this person opens on the FieldServe side (lib/ds/merged-pages), left out of its menu.
 */
export async function getDsShell(merged: readonly string[] = []): Promise<DsShell | null> {
  const user = await getCurrentUser().catch(() => null);
  if (!user) return null;
  const nav = (await dsMenu(user)).nav.filter((n) => !merged.includes(n.key));
  const view = (await cookies()).get(VIEW_COOKIE)?.value;
  const field = viewProfile(user.role, view) === "field" && !isDispatcher(user) && (isAdminRole(user.role) || !supportStaff(user.roleTitle));
  return {
    nav: nav.map((n) => ({ key: n.key, href: hrefOf(n), label: n.label, icon: n.icon })),
    clients: user.clients.map((c) => ({ id: c.id, key: c.key, name: c.name })),
    customerId: user.client.id,
    userId: user.id,
    fleets: user.fleetTree,
    fleet: user.viewFleets,
    view: canSwitchView(user.role) ? (viewProfile(user.role, view) === "field" ? "tech" : "admin") : null,
    canCreate: canWriteRecords(user),
    canExport: can(user, "export"),
    addsClients: user.role === "SUPER_ADMIN",
    customer: isCustomer(user),
    field,
    sharesPlace: field && user.core9 && user.role === "STANDARD_USER",
    home: field ? "/ds/field" : "/home",
  };
}
