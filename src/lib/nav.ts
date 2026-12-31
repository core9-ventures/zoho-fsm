import type { AppRole } from "./roles";

/**
 * The dashboard menu and the role that may open each area. Middleware (edge) and the sidebar
 * both read this, so a menu item and its route guard can never disagree.
 */
export type NavItem = {
  href: string;
  label: string;
  icon: NavIcon;
  roles: AppRole[];
  /** Phase that delivers the screen (shown on screens not built yet). */
  phase: number;
  group:
    | "Operations"
    | "Non Dedicated"
    | "DriveSense"
    | "Customers"
    | "Billing"
    | "Insights"
    | "Admin"
    | "Platform"
    | "Field";
};

export type NavIcon =
  | "dashboard"
  | "requests"
  | "workOrders"
  | "dispatch"
  | "map"
  | "customers"
  | "assets"
  | "estimates"
  | "invoices"
  | "maintenance"
  | "reports"
  | "users"
  | "catalog"
  | "settings"
  | "companies"
  | "mobileApp"
  | "jobs"
  | "checklists"
  | "roles"
  | "ndEntries"
  | "ndChat"
  | "ndTamper"
  | "ndSettings"
  | "driveSense";

const OPS: AppRole[] = ["ADMIN", "DISPATCHER"];
const ADMIN: AppRole[] = ["ADMIN"];
const ND: AppRole[] = ["ADMIN", "DISPATCHER", "GATE_STAFF"];
/** The DriveSense service pages (ds-job merge, /ds); keep in step with DS_ROLE_OF in lib/ds/roles.ts. */
const DS: AppRole[] = ["SUPER_ADMIN", "ADMIN", "DISPATCHER", "MASTER_ADMIN", "STANDARD_USER", "VIEWER"];

export const NAV: NavItem[] = [
  { href: "/dashboard", label: "Dashboard", icon: "dashboard", roles: OPS, phase: 8, group: "Operations" },
  { href: "/requests", label: "Service requests", icon: "requests", roles: OPS, phase: 3, group: "Operations" },
  { href: "/work-orders", label: "Work orders", icon: "workOrders", roles: OPS, phase: 3, group: "Operations" },
  { href: "/installations", label: "Installations", icon: "assets", roles: OPS, phase: 9, group: "Operations" },
  { href: "/devices", label: "Device stock", icon: "assets", roles: OPS, phase: 9, group: "Operations" },
  { href: "/dispatch", label: "Dispatch board", icon: "dispatch", roles: OPS, phase: 4, group: "Operations" },
  { href: "/live-map", label: "Live map", icon: "map", roles: OPS, phase: 5, group: "Operations" },
  { href: "/attendance", label: "Attendance", icon: "users", roles: OPS, phase: 11, group: "Operations" },
  { href: "/tower/health", label: "Vehicle health", icon: "ndTamper", roles: OPS, phase: 10, group: "Operations" },
  { href: "/tower/live", label: "Live video", icon: "ndTamper", roles: OPS, phase: 10, group: "Operations" },
  { href: "/tower/safety", label: "Safety", icon: "ndTamper", roles: OPS, phase: 10, group: "Operations" },
  { href: "/tower/shifts", label: "Driver shifts", icon: "ndTamper", roles: OPS, phase: 10, group: "Operations" },
  { href: "/tower/trends", label: "Trend analysis", icon: "ndTamper", roles: OPS, phase: 10, group: "Operations" },
  { href: "/nd/home", label: "ND home", icon: "dashboard", roles: OPS, phase: 10, group: "Non Dedicated" },
  { href: "/nd/entries", label: "Pre-trip inspection", icon: "ndEntries", roles: ND, phase: 10, group: "Non Dedicated" },
  { href: "/nd/chat", label: "ND team chat", icon: "ndChat", roles: ND, phase: 10, group: "Non Dedicated" },
  { href: "/nd/tamper", label: "Trip monitoring", icon: "ndTamper", roles: OPS, phase: 10, group: "Non Dedicated" },
  { href: "/nd/redo", label: "Device recovery", icon: "ndTamper", roles: OPS, phase: 10, group: "Non Dedicated" },
  { href: "/nd/sites", label: "Site coverage", icon: "ndSettings", roles: ADMIN, phase: 10, group: "Non Dedicated" },
  { href: "/nd/settings", label: "Inspection rules", icon: "ndSettings", roles: ADMIN, phase: 10, group: "Non Dedicated" },
  { href: "/ds", label: "DriveSense service", icon: "driveSense", roles: DS, phase: 11, group: "DriveSense" },
  { href: "/customers", label: "Customers", icon: "customers", roles: OPS, phase: 2, group: "Customers" },
  { href: "/assets", label: "Assets", icon: "assets", roles: OPS, phase: 2, group: "Customers" },
  { href: "/estimates", label: "Estimates", icon: "estimates", roles: OPS, phase: 6, group: "Billing" },
  { href: "/invoices", label: "Invoices", icon: "invoices", roles: OPS, phase: 6, group: "Billing" },
  { href: "/maintenance", label: "Maintenance plans", icon: "maintenance", roles: ADMIN, phase: 7, group: "Billing" },
  { href: "/reports", label: "Reports", icon: "reports", roles: OPS, phase: 8, group: "Insights" },
  { href: "/users", label: "Users & technicians", icon: "users", roles: ADMIN, phase: 1, group: "Admin" },
  { href: "/roles", label: "Role management", icon: "roles", roles: ADMIN, phase: 1, group: "Admin" },
  { href: "/catalog", label: "Service catalog", icon: "catalog", roles: ADMIN, phase: 2, group: "Admin" },
  { href: "/checklists", label: "Checklist templates", icon: "checklists", roles: ADMIN, phase: 3, group: "Admin" },
  { href: "/settings", label: "Company settings", icon: "settings", roles: ADMIN, phase: 1, group: "Admin" },
  { href: "/settings/connections", label: "Connections", icon: "settings", roles: ["ADMIN", "SUPER_ADMIN"], phase: 11, group: "Admin" },
  { href: "/settings/live", label: "Live functions", icon: "settings", roles: ["ADMIN", "SUPER_ADMIN"], phase: 11, group: "Admin" },
  { href: "/settings/emails", label: "Scheduled emails", icon: "settings", roles: ["ADMIN", "SUPER_ADMIN"], phase: 11, group: "Admin" },
  { href: "/companies", label: "Companies", icon: "companies", roles: ["SUPER_ADMIN"], phase: 1, group: "Platform" },
  { href: "/mobile-app", label: "Mobile app", icon: "mobileApp", roles: ["SUPER_ADMIN"], phase: 1, group: "Platform" },
  { href: "/my-jobs", label: "My jobs", icon: "jobs", roles: ["TECHNICIAN"], phase: 5, group: "Field" },
];

/** The nav item that owns a path (longest matching prefix). */
export function navItemFor(pathname: string): NavItem | undefined {
  return NAV.filter((n) => pathname === n.href || pathname.startsWith(`${n.href}/`)).sort(
    (a, b) => b.href.length - a.href.length,
  )[0];
}

export const navFor = (role: AppRole) => NAV.filter((n) => n.roles.includes(role));
