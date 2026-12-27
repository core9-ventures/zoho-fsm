/**
 * The portal's menu (old portal: core.js:278, users.js:133, activity.js:37). The sidebar and the page guard both
 * filter it with `pageAllowed`, so a menu item and its route guard can never disagree.
 */
export type NavIcon =
  | "dashboard"
  | "mywork"
  | "visit"
  | "fleet"
  | "devices"
  | "inventory"
  | "installation"
  | "service"
  | "pictures"
  | "invoicing"
  | "reports"
  | "activity"
  | "users"
  | "admin"
  | "embed";

export type NavItem = {
  /** Page key, also the URL ("/ds/fleet": every ds page lives under /ds in FSM). */
  key: string;
  label: string;
  icon: NavIcon;
  /** Phase that delivers the screen (shown on screens not built yet). */
  phase: number;
  /** Embedded pages (Admin › Layout) open at /ds/embed/<key>. */
  href?: string;
};

export const NAV: NavItem[] = [
  { key: "dashboard", label: "Dashboard", icon: "dashboard", phase: 3 },
  { key: "field", label: "My work", icon: "mywork", phase: 3 },
  { key: "visit", label: "Log a visit", icon: "visit", phase: 3 },
  { key: "fleet", label: "Fleet", icon: "fleet", phase: 3 },
  { key: "devices", label: "Devices", icon: "devices", phase: 3 },
  { key: "inventory", label: "Inventory", icon: "inventory", phase: 3 },
  { key: "installation", label: "Installation", icon: "installation", phase: 3 },
  { key: "service", label: "Service", icon: "service", phase: 3 },
  { key: "pictures", label: "Pictures", icon: "pictures", phase: 5 },
  { key: "invoicing", label: "Invoicing", icon: "invoicing", phase: 5 },
  { key: "reports", label: "Reports", icon: "reports", phase: 5 },
  { key: "activity", label: "Activity log", icon: "activity", phase: 3 },
  { key: "users", label: "Users", icon: "users", phase: 6 },
  { key: "admin", label: "Admin", icon: "admin", phase: 5 },
];

/** Support and Control Tower staff: the tampering cases (on Service) and the vehicles. */
export const SUPPORT_MENU = ["service", "fleet"];
/** The menu of technicians: what they have to do, and logging it. A vehicle opens from their work list. */
export const FIELD_MENU = ["field", "visit"];
/** Dispatchers have the technicians' rights here, but plan the work, so they keep the vehicles. */
export const DISPATCH_MENU = [...FIELD_MENU, "fleet"];
/** Left out of the admin view: admins log a visit from Service, Installation or the vehicle's own page. */
export const TECH_ONLY = ["field", "visit"];

export const hrefOf = (item: NavItem) => item.href ?? `/ds/${item.key}`;

/** Embedded page: a menu item that shows another dashboard or page (legacy Admin › Layout "embedded page"). */
export type Embed = { key: string; name: string; url: string };
/** A client's layout (legacy config/labels): menu order, renamed items, pages hidden for everyone, embedded pages. */
export type Layout = {
  _order?: string[];
  _hidden?: string[];
  _embeds?: Embed[];
  [key: string]: unknown;
};
/** Embedded-page keys look like "x" + 6 letters/digits (legacy). */
export const EMBED_KEY = /^x[a-z0-9]{6}$/;
/** Pages that can never be hidden for everyone. */
export const LOCKED_PAGES = ["dashboard", "users", "admin"];

/** Custom name of a page (legacy LBL), else its default name. */
export const labelOf = (layout: Layout, key: string, fallback: string) => {
  const v = layout[key];
  return typeof v === "string" && v.trim() ? v.trim() : fallback;
};

/** The menu with the client's names, order and embedded pages applied (legacy navOrdered). Hiding is done by the caller. */
export function applyLayout(nav: NavItem[], layout: Layout): NavItem[] {
  const all: NavItem[] = [
    ...nav.map((n) => ({ ...n, label: labelOf(layout, n.key, n.label) })),
    ...(layout._embeds ?? []).map((e) => ({
      key: e.key,
      label: e.name,
      icon: "embed" as const,
      phase: 0,
      href: `/ds/embed/${e.key}`,
    })),
  ];
  const order = layout._order ?? [];
  const rank = (k: string) => {
    const i = order.indexOf(k);
    return i < 0 ? 999 : i;
  };
  return all
    .map((n, i) => ({ n, i }))
    .sort((a, b) => rank(a.n.key) - rank(b.n.key) || a.i - b.i)
    .map((x) => x.n);
}
