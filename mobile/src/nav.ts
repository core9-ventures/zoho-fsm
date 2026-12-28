import {
  Activity,
  BarChart3,
  Cpu,
  Gauge,
  Package,
  ClipboardCheck,
  UserCog,
  Boxes,
  Lock,
  Briefcase,
  Building2,
  CalendarClock,
  ClipboardList,
  FileText,
  LayoutDashboard,
  MapPin,
  MessagesSquare,
  PackageSearch,
  PlusCircle,
  Receipt,
  Settings,
  ShieldCheck,
  Truck,
  User,
  Users,
  Wrench,
  type LucideIcon,
} from "lucide-react";

export type NavItem = { to: string; label: string; icon: LucideIcon; phase: number; adminOnly?: boolean; dsPage?: string };

/** Technician: bottom tabs (the same three as the web app). */
export const TECH_TABS: NavItem[] = [
  { to: "/my-jobs", label: "My jobs", icon: Briefcase, phase: 3 },
  { to: "/new-installation", label: "Installation", icon: PlusCircle, phase: 3 },
  { to: "/account", label: "Account", icon: User, phase: 3 },
];

/** Gate staff (Non Dedicated): bottom tabs. */
export const ND_TABS: NavItem[] = [
  { to: "/nd/chat", label: "ND chat", icon: MessagesSquare, phase: 6 },
  { to: "/nd/entries", label: "Vehicle entries", icon: Truck, phase: 6 },
  { to: "/account", label: "Account", icon: User, phase: 6 },
];

/** Office: the menu (same screens as the web portal); phase says when each one is built. */
export const OFFICE_MENU: NavItem[] = [
  { to: "/dashboard", label: "Dashboard", icon: LayoutDashboard, phase: 5 },
  { to: "/dispatch", label: "Dispatch", icon: CalendarClock, phase: 4 },
  { to: "/work-orders", label: "Work orders", icon: ClipboardList, phase: 4 },
  { to: "/customers", label: "Customers", icon: Building2, phase: 4 },
  { to: "/installations", label: "Installations", icon: PackageSearch, phase: 4 },
  { to: "/estimates", label: "Estimates", icon: FileText, phase: 4 },
  { to: "/invoices", label: "Invoices", icon: Receipt, phase: 4 },
  { to: "/catalog", label: "Catalog", icon: Boxes, phase: 4, adminOnly: true },
  { to: "/assets", label: "Assets", icon: Wrench, phase: 4 },
  { to: "/maintenance", label: "Maintenance", icon: ShieldCheck, phase: 4, adminOnly: true },
  { to: "/reports", label: "Reports", icon: BarChart3, phase: 5 },
  { to: "/live-map", label: "Live map", icon: MapPin, phase: 5 },
  { to: "/users", label: "Users", icon: Users, phase: 5, adminOnly: true },
  { to: "/roles", label: "Roles", icon: Lock, phase: 5, adminOnly: true },
  { to: "/settings", label: "Settings", icon: Settings, phase: 5, adminOnly: true },
  { to: "/nd/chat", label: "ND chat", icon: MessagesSquare, phase: 6 },
  { to: "/nd/entries", label: "Vehicle entries (ND)", icon: Truck, phase: 6 },
];

/**
 * Office › DriveSense (the website's DriveSense menu group). `dsPage` is the page key the server checks: an item shows
 * only when this person may open that page in the client picked.
 */
export const DS_MENU: NavItem[] = [
  { to: "/ds/dashboard", label: "Dashboard", icon: Gauge, phase: 7, dsPage: "dashboard" },
  { to: "/ds/fleet", label: "Fleet", icon: Truck, phase: 7, dsPage: "fleet" },
  { to: "/ds/devices", label: "Devices", icon: Cpu, phase: 7, dsPage: "devices" },
  { to: "/ds/inventory", label: "Inventory", icon: Package, phase: 7, dsPage: "inventory" },
  { to: "/ds/service", label: "Service", icon: ClipboardCheck, phase: 7, dsPage: "service" },
  { to: "/ds/invoicing", label: "Invoicing", icon: Receipt, phase: 7, dsPage: "invoicing" },
  { to: "/ds/reports", label: "Reports", icon: BarChart3, phase: 7, dsPage: "reports" },
  { to: "/ds/activity", label: "Activity log", icon: Activity, phase: 7, dsPage: "activity" },
  { to: "/ds/users", label: "Users", icon: UserCog, phase: 7, dsPage: "users" },
];
