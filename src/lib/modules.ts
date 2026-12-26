/**
 * The main menu: modules across the top, each with pages, each page with tabs. This only arranges pages that exist;
 * who may open them is decided by nav.ts (FieldServe pages) and lib/ds/shell.ts (DriveSense pages), so a tab shows only
 * when its `gate` is allowed. A page without a visible tab, and a module without a visible page, are left out.
 */
export type ModuleIcon = "dashboard" | "work" | "vehicles" | "tower" | "devices" | "nd" | "billing" | "settings";

/** What must be allowed: a FieldServe menu page, a DriveSense menu key, or logging visits. */
type Gate = { fsm: string } | { ds: string } | { visits: true };

export type MenuTab = { label: string; href: string; gate: Gate; /** Other paths that belong to this tab. */ also?: string[] };
/** `key`: the page has its own dashboard, its first tab (/overview/<module>/<key>). */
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
        hint: "Key numbers for the fleet and the work",
        tabs: [ds("Fleet and service", "dashboard"), fsm("Jobs and revenue", "/dashboard")],
      },
    ],
  },
  {
    key: "work",
    label: "Work",
    icon: "work",
    pages: [
      {
        key: "jobs",
        label: "Jobs and dispatch",
        hint: "Plan jobs and assign technicians",
        tabs: [
          fsm("Jobs", "/work-orders"),
          fsm("Requests", "/requests"),
          fsm("Dispatch", "/dispatch"),
          fsm("Technician locations", "/live-map"),
          fsm("Repeat plans", "/maintenance"),
        ],
      },
      {
        key: "visits",
        label: "Visits",
        hint: "Record a visit or turn messages into visits",
        tabs: [
          ds("My day", "field"),
          { label: "New visit", href: "/ds/visit", gate: { visits: true } },
          { label: "Messages to visits", href: "/ds/records/paste", gate: { visits: true }, also: ["/ds/records/verify"] },
        ],
      },
      { label: "My jobs", hint: "Jobs assigned to you", tabs: [fsm("My jobs", "/my-jobs")] },
    ],
  },
  {
    key: "vehicles",
    label: "Vehicles",
    icon: "vehicles",
    pages: [
      {
        key: "register",
        label: "Vehicle register",
        hint: "Vehicles, transporters and customers",
        tabs: [ds("All vehicles", "fleet"), fsm("Assets", "/assets"), fsm("Customers", "/customers")],
      },
      {
        key: "service",
        label: "Service",
        hint: "Quarterly service, extra visits and tampering",
        tabs: [ds("Service", "service", ["/ds/records"])],
      },
      {
        key: "installation",
        label: "Installation",
        hint: "Installations, removals and their photos",
        tabs: [
          fsm("All records", "/installations"),
          fsm("By client", "/installations/drivesense", "/installations"),
          ds("Installation", "installation"),
        ],
      },
      { key: "pictures", label: "Pictures", hint: "Every picture, by vehicle and label", tabs: [ds("Pictures", "pictures")] },
    ],
  },
  {
    key: "tower",
    label: "Control tower",
    icon: "tower",
    pages: [
      { key: "health", label: "Health", hint: "Offline, not alerting and blocked cameras", tabs: [fsm("Health", "/tower/health")] },
      { key: "safety", label: "Safety", hint: "Driving alerts, risk and follow-ups", tabs: [fsm("Safety", "/tower/safety")] },
    ],
  },
  {
    key: "devices",
    label: "Devices",
    icon: "devices",
    pages: [
      { key: "register", label: "Device register", hint: "Every device, where it is and who owns it", tabs: [ds("All devices", "devices")] },
      {
        key: "stock",
        label: "Stock and repairs",
        hint: "Stock, repairs and movements",
        tabs: [ds("Stock and movements", "inventory"), fsm("Installation stock", "/devices")],
      },
    ],
  },
  {
    key: "nd",
    label: "ND trips",
    icon: "nd",
    pages: [
      { key: "trips", label: "Trips", hint: "Trips on the road and tamper warnings", tabs: [fsm("Tamper watch", "/nd/tamper")] },
      { key: "testing", label: "Vehicle testing", hint: "Test a vehicle before its trip", tabs: [fsm("Vehicle entries", "/nd/entries")] },
      { key: "permanent", label: "Permanent devices", hint: "Offline devices to fix or remove", tabs: [fsm("Redo and removal", "/nd/redo")] },
      { key: "chat", label: "Chat", hint: "Gate staff and the Core9 team", tabs: [fsm("ND chat", "/nd/chat")] },
      { key: "sites", label: "Tracked sites", hint: "The plants ND follows", tabs: [fsm("Tracked sites", "/nd/sites")] },
      { label: "Test settings", hint: "Checks, limits and messages of the test", tabs: [fsm("Test settings", "/nd/settings")] },
    ],
  },
  {
    key: "billing",
    label: "Billing and reports",
    icon: "billing",
    pages: [
      {
        key: "billing",
        label: "Billing",
        hint: "Billing pack, challans, estimates and invoices",
        tabs: [
          ds("Billing pack", "invoicing"),
          fsm("Estimates", "/estimates"),
          fsm("Invoices", "/invoices"),
          fsm("Catalog", "/catalog"),
        ],
      },
      {
        key: "reports",
        label: "Reports",
        hint: "Reports with Excel and CSV downloads",
        tabs: [ds("Fleet and service", "reports"), fsm("Jobs and revenue", "/reports")],
      },
    ],
  },
  {
    key: "settings",
    label: "Settings",
    icon: "settings",
    pages: [
      { key: "activity", label: "Activity log", hint: "Who changed what, and when", tabs: [ds("Activity", "activity")] },
      {
        key: "users",
        label: "Users",
        hint: "People, their rights and sign-ins",
        tabs: [fsm("People", "/users"), fsm("Roles", "/roles"), ds("Client access and sign-ins", "users")],
      },
      {
        key: "admin",
        label: "Admin",
        hint: "Clients, imports, connections and templates",
        tabs: [
          ds("Admin", "admin"),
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
  /** Gets the module dashboards (office people; not the field, gate staff or the Tech view). */
  overview?: boolean;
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
  }))
    .filter((m) => m.pages.length > 0)
    .map((m) => (access.overview ? withDashboards(m) : m));
}

export const overviewHref = (module: string, page?: string) => `/overview/${module}${page ? `/${page}` : ""}`;

/** A dashboard as the first tab of each page, and one for the whole module when it has more than one of them. */
function withDashboards(m: MenuModule): MenuModule {
  const own = m.pages.filter((p) => p.key);
  const dashboard = (label: string, page?: string): MenuTab => {
    const href = overviewHref(m.key, page);
    return { label, href, gate: { fsm: href } };
  };
  const pages = m.pages.map((p) => (p.key ? { ...p, tabs: [dashboard("Dashboard", p.key), ...p.tabs] } : p));
  if (own.length < 2) return { ...m, pages };
  const whole: MenuPage = { label: "Overview", hint: `Dashboard of ${m.label}`, tabs: [dashboard("Overview")] };
  return { ...m, pages: [whole, ...pages] };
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
