/** Role helpers shared by middleware (edge), server and client code. No server imports here. */
import type { AppRole as FsmRole } from "@/lib/roles";
export const ROLES = ["SUPER_ADMIN", "MASTER_ADMIN", "STANDARD_USER", "VIEWER"] as const;
export type AppRole = (typeof ROLES)[number];

/** Roles that see billing (invoices, delivery notes, rates): Core9 admins. config/access.json › adminRoles. */
export const ADMIN_ROLES: AppRole[] = ["SUPER_ADMIN", "MASTER_ADMIN"];

export const ROLE_LABEL: Record<AppRole, string> = {
  SUPER_ADMIN: "Super Admin",
  MASTER_ADMIN: "Master Admin",
  STANDARD_USER: "Standard User",
  VIEWER: "Viewer",
};

/** The old portal's role names → ours (used by the importer). */
export const ROLE_FROM_LABEL: Record<string, AppRole> = Object.fromEntries(
  Object.entries(ROLE_LABEL).map(([k, v]) => [v, k as AppRole]),
) as Record<string, AppRole>;

export const isAdminRole = (role: AppRole) => ADMIN_ROLES.includes(role);

/** A client's own person who looks but does not log visits: the short customer menu, and asking for a visit. */
export const isCustomer = (u: { core9: boolean; role: AppRole }) => !u.core9 && u.role === "VIEWER";

/** Which menu a person gets: admins see everything, field staff a short one, viewers the read-only pages. */
export type MenuProfile = "admin" | "field" | "viewer";
export const menuProfile = (role: AppRole): MenuProfile =>
  isAdminRole(role) ? "admin" : role === "STANDARD_USER" ? "field" : "viewer";

/** The two views of the portal. Field staff always work in the tech view; admins can switch between the two. */
export const VIEWS = [
  ["tech", "Tech"],
  ["admin", "Admin"],
] as const;
export type View = (typeof VIEWS)[number][0];
export const VIEW_COOKIE = "ds_view";
export const isView = (v: unknown): v is View => VIEWS.some(([k]) => k === v);
export const canSwitchView = isAdminRole;

/**
 * The menu after the person's chosen view. Only an admin's choice counts, so a cookie left in a shared browser never
 * changes what field staff or viewers get. It changes the menu, never the permissions.
 */
export const viewProfile = (role: AppRole, chosen: unknown): MenuProfile =>
  canSwitchView(role) && chosen === "tech" ? "field" : menuProfile(role);

/**
 * Where a person lands after sign-in: an admin in the view they chose, else the dashboard; field staff (and anyone else
 * on a phone) on My work, the rest on the dashboard.
 */
export const homeFor = (role: AppRole | undefined, phone: boolean, chosen?: unknown) => {
  if (role && canSwitchView(role)) return chosen === "tech" ? "/ds/field" : "/ds/dashboard";
  return phone || (role && menuProfile(role) === "field") ? "/ds/field" : "/ds/dashboard";
};

/**
 * FSM merge: a person's FSM role decides their ds role (sign-in is FSM's). Technicians and gate staff do not use the
 * DriveSense service pages.
 */
export const DS_ROLE_OF: Record<FsmRole, AppRole | null> = {
  SUPER_ADMIN: "SUPER_ADMIN",
  // FieldServe Admins are Core9's top admins, as Super Admin was in ds-job: all Admin tabs (Delete, Clients, Job
  // Tracker & Zoho, Backup). Client admins get Master Admin.
  ADMIN: "SUPER_ADMIN",
  DISPATCHER: "STANDARD_USER",
  MASTER_ADMIN: "MASTER_ADMIN",
  STANDARD_USER: "STANDARD_USER",
  VIEWER: "VIEWER",
  CUSTOMER: null,
  TECHNICIAN: null,
  GATE_STAFF: null,
};
export const dsRoleOf = (role: FsmRole): AppRole | null => DS_ROLE_OF[role] ?? null;
/** FSM roles that may open /ds at all (the FSM menu link and page guard use this). */
export const DS_FSM_ROLES = (Object.keys(DS_ROLE_OF) as FsmRole[]).filter((r) => DS_ROLE_OF[r] !== null);
