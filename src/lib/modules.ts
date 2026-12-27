/**
 * The main menu: modules across the top, each with pages, each page with tabs. This only arranges pages that exist;
 * who may open them is decided by nav.ts (FieldServe pages) and lib/ds/shell.ts (DriveSense pages), so a tab shows only
 * when its `gate` is allowed. A page without a visible tab, and a module without a visible page, are left out.
 */
export type ModuleIcon = "dashboard" | "work" | "vehicles" | "tower" | "devices" | "nd" | "billing" | "settings";

/** What must be allowed: a FieldServe menu page, a DriveSense menu key, or logging visits. */
type Gate = { fsm: string } | { ds: string } | { visits: true };

export type MenuTab = { label: string; href: string; gate: Gate; /** Other paths that belong to this tab. */ also?: string[] };
/** `key`: the page has counters and charts on its own screens (components/overview, modules/overview). */
export type MenuPage = { key?: string; label: string; hint: string; tabs: MenuTab[] };
export type MenuModule = { key: string; label: string; icon: ModuleIcon; pages: MenuPage[] };

const fsm = (label: string, href: string, gate = href): MenuTab => ({ label, href, gate: { fsm: gate } });
const ds = (label: string, key: string, also?: string[]): MenuTab => ({ label, href: `/ds/${key}`, gate: { ds: key }, also });

export const MODULES: MenuModule[] = [
  {
    key: "dashboard",
    label: "Dashboard",
    icon: "dashboard",
    pages: [
      {
        label: "Dashboard",
        hint: "Key figures across the fleet and operations",
        tabs: [ds("Fleet performance", "dashboard"), fsm("Operations and revenue", "/dashboard")],
      },
    ],
  },
  {
    key: "work",
    label: "Operations",
    icon: "work",
    pages: [
      {
        key: "jobs",
        label: "Work orders and dispatch",
        hint: "Planning, scheduling and technician assignment",
        tabs: [
          fsm("Work orders", "/work-orders"),
          fsm("Service requests", "/requests"),
          fsm("Dispatch board", "/dispatch"),
          fsm("Live map", "/live-map"),
          fsm("Maintenance plans", "/maintenance"),
        ],
      },
      {
        key: "visits",
        label: "Field visits",
        hint: "Visit logging and field message import",
        tabs: [
          ds("My work", "field"),
          { label: "Log a visit", href: "/ds/visit", gate: { visits: true } },
          { label: "Import field messages", href: "/ds/records/paste", gate: { visits: true }, also: ["/ds/records/verify"] },
        ],
      },
      { label: "My jobs", hint: "Work assigned to you", tabs: [fsm("My jobs", "/my-jobs")] },
    ],
  },
  {
    key: "vehicles",
    label: "Fleet and assets",
    icon: "vehicles",
    pages: [
      {
        key: "register",
        label: "Vehicles and assets",
        hint: "Vehicles, installed equipment and customers",
        tabs: [ds("Vehicles", "fleet"), fsm("Assets", "/assets"), fsm("Customers", "/customers")],
      },
      {
        key: "service",
        label: "Service and tampering",
        hint: "Quarterly service, extra visits and tampering cases",
        tabs: [ds("Service", "service", ["/ds/records"])],
      },
      {
        key: "installation",
        label: "Installations",
        hint: "Installation and removal records with evidence",
        tabs: [
          fsm("All records", "/installations"),
          fsm("By client", "/installations/drivesense", "/installations"),
          ds("Installation", "installation"),
        ],
      },
      { key: "pictures", label: "Photo library", hint: "Field evidence by vehicle and category", tabs: [ds("Photo library", "pictures")] },
    ],
  },
  {
    key: "tower",
    label: "Control tower",
    icon: "tower",
    pages: [
      { key: "health", label: "Vehicle health", hint: "Connectivity, alerting and camera status", tabs: [fsm("Vehicle health", "/tower/health")] },
      { key: "safety", label: "Safety", hint: "Driving alerts, risk levels and follow-up", tabs: [fsm("Safety", "/tower/safety")] },
    ],
  },
  {
    key: "devices",
    label: "Devices",
    icon: "devices",
    pages: [
      { key: "register", label: "Device register", hint: "Location, ownership and status of each device", tabs: [ds("Devices", "devices")] },
      {
        key: "stock",
        label: "Inventory and repairs",
        hint: "Stock levels, repairs and movements",
        tabs: [ds("Inventory", "inventory"), fsm("Device stock", "/devices")],
      },
    ],
  },
  {
    key: "nd",
    label: "ND operations",
    icon: "nd",
    pages: [
      { key: "trips", label: "Trip monitoring", hint: "Active trips and tamper alerts", tabs: [fsm("Trip monitoring", "/nd/tamper")] },
      { key: "testing", label: "Pre-trip inspection", hint: "Device checks before departure", tabs: [fsm("Pre-trip inspection", "/nd/entries")] },
      { key: "permanent", label: "Device recovery", hint: "Offline fixed devices for repair or removal", tabs: [fsm("Device recovery", "/nd/redo")] },
      { key: "chat", label: "Gate support", hint: "Messaging between gate staff and Core9", tabs: [fsm("Gate support", "/nd/chat")] },
      { key: "sites", label: "Site coverage", hint: "Plants included in ND monitoring", tabs: [fsm("Site coverage", "/nd/sites")] },
      { label: "Inspection rules", hint: "Checks, limits and gate instructions", tabs: [fsm("Inspection rules", "/nd/settings")] },
    ],
  },
  {
    key: "billing",
    label: "Finance and reports",
    icon: "billing",
    pages: [
      {
        key: "billing",
        label: "Billing",
        hint: "Billing packs, challans, estimates and invoices",
        tabs: [
          ds("Billing pack", "invoicing"),
          fsm("Estimates", "/estimates"),
          fsm("Invoices", "/invoices"),
          fsm("Service catalog", "/catalog"),
        ],
      },
      {
        key: "reports",
        label: "Reports",
        hint: "Performance reports with Excel and CSV export",
        tabs: [ds("Fleet performance", "reports"), fsm("Operations and revenue", "/reports")],
      },
    ],
  },
  {
    key: "settings",
    label: "Settings",
    icon: "settings",
    pages: [
      { key: "activity", label: "Activity log", hint: "Record of changes by user and time", tabs: [ds("Activity log", "activity")] },
      {
        key: "users",
        label: "Users and access",
        hint: "Accounts, roles and sign-in history",
        tabs: [fsm("Users", "/users"), fsm("Roles", "/roles"), ds("Client access", "users")],
      },
      {
        key: "admin",
        label: "Administration",
        hint: "Clients, data imports, integrations and templates",
        tabs: [
          ds("Clients and integrations", "admin"),
          fsm("Company", "/settings"),
          fsm("Checklists", "/checklists"),
          fsm("Companies", "/companies"),
          fsm("Mobile app", "/mobile-app"),
        ],
      },
    ],
  },
];

export type MenuAccess = {
  /** FieldServe menu pages this person may open. */
  fsm: readonly string[];
  /** DriveSense menu entries this person may open, with the client's own names for them. */
  ds: readonly { key: string; href: string; label: string }[];
  /** May log visits. */
  visits: boolean;
};

/** Every DriveSense key and FieldServe page the menu places somewhere. */
const placed = MODULES.flatMap((m) => m.pages.flatMap((p) => p.tabs));
const placedDs = new Set([...placed.flatMap((t) => ("ds" in t.gate ? [t.gate.ds] : [])), "visit"]);

/** The menu of this person. DriveSense pages the menu does not know (a client's own embedded pages) go to Dashboard. */
export function menuFor(access: MenuAccess): MenuModule[] {
  const fsmAllowed = new Set(access.fsm);
  const dsAllowed = new Set(access.ds.map((d) => d.key));
  const open = (gate: Gate) =>
    "fsm" in gate ? fsmAllowed.has(gate.fsm) : "ds" in gate ? dsAllowed.has(gate.ds) : access.visits;
  const extra: MenuPage[] = access.ds
    .filter((d) => !placedDs.has(d.key))
    .map((d) => ({ label: d.label, hint: "Added for this client", tabs: [{ label: d.label, href: d.href, gate: { ds: d.key } }] }));
  return MODULES.map((m) => ({
    ...m,
    pages: [...m.pages, ...(m.key === "dashboard" ? extra : [])]
      .map((p) => ({ ...p, tabs: p.tabs.filter((t) => open(t.gate)) }))
      .filter((p) => p.tabs.length > 0),
  })).filter((m) => m.pages.length > 0);
}

const owns = (href: string, pathname: string) => pathname === href || pathname.startsWith(`${href}/`);

/** The module, page and tab a path belongs to (the longest matching address wins). */
export function placeOf(menu: MenuModule[], pathname: string) {
  let best: { module: MenuModule; page: MenuPage; tab: MenuTab; length: number } | null = null;
  for (const mod of menu)
    for (const page of mod.pages)
      for (const tab of page.tabs)
        for (const href of [tab.href, ...(tab.also ?? [])])
          if (owns(href, pathname) && href.length > (best?.length ?? 0)) best = { module: mod, page, tab, length: href.length };
  return best;
}
