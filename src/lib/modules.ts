/**
 * The main menu: every module is a space of its own, with pages, each page with tabs. This only arranges pages that exist;
 * who may open them is decided by nav.ts (FSM pages) and lib/ds/shell.ts (DriveSense pages), so a tab shows only
 * when its `gate` is allowed. A page without a visible tab, and a module without a visible page, are left out.
 * Core9's own people get MODULES; a client's own people get CUSTOMER_MODULES, the same screens under fewer names.
 */
export type ModuleIcon = "home" | "work" | "installations" | "team" | "vehicles" | "tower" | "devices" | "nd" | "inspect" | "recovery" | "chat" | "billing" | "settings";

/** What must be allowed: an FSM menu page, a DriveSense menu key, logging visits, or the Home page (a customer's: asking too). */
type Gate = { fsm: string } | { ds: string } | { visits: true } | { home: true };

export type MenuTab = { label: string; href: string; gate: Gate; /** Other paths that belong to this tab. */ also?: string[] };
/** `key`: the page has counters and charts on its own screens, under this name in modules/overview. */
export type MenuPage = { key?: string; label: string; hint: string; tabs: MenuTab[] };
/** `hint`: what the module is for, under its name in the side menu. */
export type MenuModule = { key: string; label: string; hint?: string; icon: ModuleIcon; pages: MenuPage[] };

const fsm = (label: string, href: string, gate = href): MenuTab => ({ label, href, gate: { fsm: gate } });
const ds = (label: string, key: string, also?: string[]): MenuTab => ({ label, href: `/ds/${key}`, gate: { ds: key }, also });
const home = (label: string): MenuTab => ({ label, href: "/home", gate: { home: true } });
const visitTabs: MenuTab[] = [
  { label: "Log a visit", href: "/ds/visit", gate: { visits: true } },
  { label: "Import field messages", href: "/ds/records/paste", gate: { visits: true }, also: ["/ds/records/verify"] },
];

export const MODULES: MenuModule[] = [
  {
    key: "home",
    label: "Home",
    hint: "The day at a glance",
    icon: "home",
    pages: [
      { label: "Tasks to review", hint: "What needs your decision, urgent first", tabs: [home("Tasks to review")] },
      {
        label: "Numbers",
        hint: "Key figures across the fleet and operations",
        tabs: [ds("Fleet performance", "dashboard"), fsm("Operations and revenue", "/dashboard")],
      },
    ],
  },
  {
    key: "tower",
    label: "Control tower",
    hint: "Live monitoring of vehicle health, safety and trends",
    icon: "tower",
    pages: [
      { key: "tower/health", label: "Vehicle health", hint: "Connectivity, alerting and camera status", tabs: [fsm("Vehicle health", "/tower/health")] },
      { label: "Live video", hint: "Watch a vehicle's cameras live", tabs: [fsm("Live video", "/tower/live")] },
      { key: "tower/safety", label: "Safety alerts", hint: "Driving alerts, risk levels and follow-up", tabs: [fsm("Safety alerts", "/tower/safety")] },
      { label: "Driver shifts", hint: "Two drivers and a change every 4 hours", tabs: [fsm("Driver shifts", "/tower/shifts")] },
      { key: "tower/trends", label: "Trend analysis", hint: "Is driving getting safer, month by month?", tabs: [fsm("Trend analysis", "/tower/trends")] },
    ],
  },
  // ND, Nestlé's own service: each function is a button of its own. Their keys start with "nd-" (menu.ts gives them a tab of their own).
  {
    key: "nd-home",
    label: "ND home",
    icon: "home",
    pages: [{ label: "ND home", hint: "What waits in ND today", tabs: [fsm("ND home", "/nd/home")] }],
  },
  {
    key: "nd-trips",
    label: "Trips",
    hint: "Nestlé trips and tamper alerts",
    icon: "nd",
    pages: [
      {
        key: "nd/trips",
        label: "Trip monitoring",
        hint: "Active trips and tamper alerts",
        tabs: [fsm("Warnings", "/nd/tamper"), fsm("Zero alerts", "/nd/tamper?tab=zero", "/nd/tamper"), fsm("Trips and alerts", "/nd/tamper?tab=trips", "/nd/tamper")],
      },
      { key: "nd/sites", label: "Tracked plants", hint: "Which plants ND follows", tabs: [fsm("Tracked plants", "/nd/sites")] },
    ],
  },
  {
    key: "nd-inspections",
    label: "Inspections",
    hint: "Is the vehicle ready for its trip?",
    icon: "inspect",
    pages: [
      { key: "nd/testing", label: "Pre-trip inspection", hint: "Device checks before departure", tabs: [fsm("Pre-trip inspection", "/nd/entries")] },
      { label: "Inspection rules", hint: "Checks, limits and instructions to technicians", tabs: [fsm("Inspection rules", "/nd/settings")] },
    ],
  },
  {
    key: "nd-recovery",
    label: "Device recovery",
    hint: "Devices that are offline or make no trips",
    icon: "recovery",
    pages: [
      {
        key: "nd/permanent",
        label: "Device recovery",
        hint: "Offline fixed devices for repair or removal",
        tabs: [
          fsm("Redo", "/nd/redo"),
          fsm("Removal", "/nd/redo?tab=removal", "/nd/redo"),
          fsm("Installed, no trips", "/nd/redo?tab=idle", "/nd/redo"),
          fsm("Permanent devices", "/nd/redo?tab=devices", "/nd/redo"),
          fsm("History", "/nd/redo?tab=history", "/nd/redo"),
        ],
      },
    ],
  },
  {
    key: "nd-chat",
    label: "ND team chat",
    icon: "chat",
    pages: [{ key: "nd/chat", label: "ND team chat", hint: "Messaging between ND technicians, Core9 and the bot", tabs: [fsm("ND team chat", "/nd/chat")] }],
  },
  {
    key: "work",
    label: "Dispatch and jobs",
    hint: "Plan the work and record it",
    icon: "work",
    pages: [
      {
        key: "work/jobs",
        label: "Work orders and dispatch",
        hint: "Planning, scheduling and technician assignment",
        tabs: [
          fsm("Work orders", "/work-orders"),
          fsm("Service requests", "/requests"),
          fsm("Dispatch board", "/dispatch"),
          fsm("Maintenance plans", "/maintenance"),
        ],
      },
      { label: "My jobs", hint: "Work assigned to you", tabs: [fsm("My jobs", "/my-jobs")] },
      {
        key: "work/visits",
        label: "Field visits",
        hint: "Plan a visit, give it to a technician, and record it",
        tabs: [
          fsm("Plan visits", "/ds/visit/plan", "/dispatch"),
          ds("My work", "field"),
          ...visitTabs,
        ],
      },
      {
        key: "work/service",
        label: "Service and tampering",
        hint: "Quarterly service, extra visits and tampering cases",
        tabs: [ds("Service", "service", ["/ds/records"])],
      },
    ],
  },
  {
    key: "installations",
    label: "Installations",
    hint: "Every device put in or taken out, with its pictures",
    icon: "installations",
    pages: [
      {
        key: "work/installation",
        label: "Records",
        hint: "Installation and removal records with evidence",
        tabs: [
          fsm("All records", "/installations"),
          fsm("By client", "/installations/drivesense", "/installations"),
          ds("Installation", "installation"),
        ],
      },
      {
        label: "Approvals",
        hint: "What an admin has to check before it counts",
        tabs: [
          fsm("Waiting for approval", "/installations?status=IN_APPROVAL", "/installations"),
          fsm("On hold", "/installations?status=ON_HOLD", "/installations"),
          fsm("Picture changes", "/installations/photo-changes", "/installations"),
        ],
      },
      { key: "work/pictures", label: "Photo library", hint: "Field evidence by vehicle and category", tabs: [ds("Photo library", "pictures")] },
    ],
  },
  {
    key: "team",
    label: "Team",
    hint: "Who is at work, and where",
    icon: "team",
    pages: [
      {
        key: "team/attendance",
        label: "Attendance",
        hint: "Selfie, place and hours of each technician",
        tabs: [
          fsm("Attendance", "/attendance"),
          fsm("Work places", "/attendance/places", "/attendance"),
          fsm("Location check", "/attendance/team", "/attendance"),
        ],
      },
      {
        label: "Technician map",
        hint: "Where technicians are now, and where they started each job",
        tabs: [fsm("Live map", "/live-map"), fsm("Job locations", "/live-map/jobs", "/live-map")],
      },
    ],
  },
  {
    key: "devices",
    label: "Inventory",
    hint: "Where every device is",
    icon: "devices",
    pages: [
      { key: "devices/register", label: "Device register", hint: "Location, ownership and status of each device", tabs: [ds("Devices", "devices")] },
      {
        key: "devices/stock",
        label: "Inventory and repairs",
        hint: "Stock levels, repairs and movements",
        tabs: [ds("Inventory", "inventory"), fsm("Device stock", "/devices")],
      },
    ],
  },
  {
    key: "vehicles",
    label: "Fleet",
    hint: "Vehicles, equipment and customers",
    icon: "vehicles",
    pages: [
      {
        key: "vehicles/register",
        label: "Vehicles and assets",
        hint: "Vehicles, installed equipment and customers",
        tabs: [ds("Vehicles", "fleet"), fsm("Assets", "/assets"), fsm("Customers", "/customers")],
      },
    ],
  },
  {
    key: "billing",
    label: "Billing and reports",
    hint: "What to charge and what to report",
    icon: "billing",
    pages: [
      {
        key: "billing/billing",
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
        key: "billing/reports",
        label: "Reports",
        hint: "Performance reports with Excel and CSV export",
        tabs: [ds("Fleet performance", "reports"), fsm("Operations and revenue", "/reports")],
      },
    ],
  },
  {
    key: "settings",
    label: "Settings",
    hint: "People, clients and the company",
    icon: "settings",
    pages: [
      { key: "settings/activity", label: "Activity log", hint: "Record of changes by user and time", tabs: [ds("Activity log", "activity")] },
      {
        key: "settings/users",
        label: "Users and access",
        hint: "Accounts, roles and sign-in history",
        tabs: [fsm("Users", "/users"), fsm("Roles", "/roles"), ds("Client access", "users")],
      },
      { label: "Connections", hint: "Logins of the systems we read from", tabs: [fsm("Connections", "/settings/connections")] },
      { label: "Live functions", hint: "Play or pause what the app does by itself", tabs: [fsm("Live functions", "/settings/live")] },
      { label: "Scheduled emails", hint: "Reports sent to chosen people", tabs: [fsm("Scheduled emails", "/settings/emails")] },
      {
        key: "settings/admin",
        label: "Administration",
        hint: "Clients, data imports, integrations and templates",
        tabs: [
          ds("Data and integrations", "admin"),
          fsm("Company", "/settings"),
          fsm("Checklists", "/checklists"),
          fsm("Companies", "/companies"),
          fsm("Mobile app", "/mobile-app"),
        ],
      },
    ],
  },
];

/**
 * What a client's own people see: their to-do, their vehicles, their visits and their reports. Every page they could open
 * before is still here; what they may open is still decided by their rights and the client's layout.
 */
export const CUSTOMER_MODULES: MenuModule[] = [
  {
    key: "home",
    label: "Home",
    hint: "What we need from you",
    icon: "home",
    pages: [
      { label: "What needs you", hint: "Vehicles we are waiting for", tabs: [home("What needs you")] },
      { label: "Numbers", hint: "Key figures of your fleet", tabs: [ds("Numbers", "dashboard")] },
    ],
  },
  {
    key: "fleet",
    label: "My fleet",
    hint: "Your vehicles and devices",
    icon: "vehicles",
    pages: [
      { key: "vehicles/register", label: "Vehicles", hint: "Your vehicles and what is installed on them", tabs: [ds("Vehicles", "fleet")] },
      { key: "devices/register", label: "Devices", hint: "Your devices and where they are", tabs: [ds("Devices", "devices")] },
      { key: "devices/stock", label: "Stock and repairs", hint: "Devices in store and in repair", tabs: [ds("Stock and repairs", "inventory")] },
    ],
  },
  {
    key: "visits",
    label: "Visits and requests",
    hint: "Ask for a visit and follow it",
    icon: "work",
    pages: [
      { label: "Ask for a visit", hint: "Send us a request and see its progress", tabs: [{ label: "Ask for a visit", href: "/ds/ask", gate: { home: true } }] },
      { label: "Log a visit", hint: "Visits your own people do", tabs: [ds("My work", "field"), ...visitTabs] },
      { key: "work/service", label: "Service visits", hint: "Quarterly service and tampering", tabs: [ds("Service visits", "service", ["/ds/records"])] },
      { key: "work/installation", label: "Installations", hint: "Installations and removals", tabs: [ds("Installations", "installation")] },
      { key: "work/pictures", label: "Photos", hint: "Pictures of each visit", tabs: [ds("Photos", "pictures")] },
    ],
  },
  {
    key: "reports",
    label: "Reports",
    hint: "Your numbers, ready to download",
    icon: "billing",
    pages: [
      { key: "billing/reports", label: "Reports", hint: "Reports with Excel download", tabs: [ds("Reports", "reports")] },
      { key: "settings/activity", label: "Activity log", hint: "Changes by person and time", tabs: [ds("Activity log", "activity")] },
    ],
  },
];

/** What a technician sees: what there is to do, and logging it. */
export const FIELD_MODULES: MenuModule[] = [
  {
    key: "work",
    label: "My work",
    icon: "work",
    pages: [{ label: "My work", hint: "Vehicles to service and visits to finish", tabs: [ds("My work", "field")] }],
  },
  {
    key: "log",
    label: "Log a visit",
    icon: "devices",
    pages: [{ label: "Log a visit", hint: "Service, installation or removal", tabs: [{ ...visitTabs[0], also: ["/ds/records"] }] }],
  },
];

/** What an ND technician sees: the chat with the team and the bot, and the vehicles they sent for inspection. */
export const ND_TECH_MODULES: MenuModule[] = [
  { key: "nd-chat", label: "Team chat", icon: "chat", pages: [{ label: "Team chat", hint: "Send a vehicle, get the answer", tabs: [fsm("Team chat", "/nd/chat")] }] },
  { key: "nd-entries", label: "Inspections", icon: "nd", pages: [{ label: "Inspections", hint: "Vehicles sent and their results", tabs: [fsm("Inspections", "/nd/entries")] }] },
];

export type MenuAccess = {
  /** FSM menu pages this person may open. */
  fsm: readonly string[];
  /** DriveSense menu entries this person may open, with the client's own names for them. */
  ds: readonly { key: string; href: string; label: string }[];
  /** May log visits. */
  visits: boolean;
  /** Has the Home page. */
  home?: boolean;
  /** One of the client's own people: the short customer menu. */
  customer?: boolean;
  /** A technician: My work and Log a visit only. */
  field?: boolean;
  /** An ND technician: Team chat and Inspections only. */
  ndTech?: boolean;
};

/** The menu of this person. DriveSense pages the menu does not know (a client's own embedded pages) go to Home. */
export function menuFor(access: MenuAccess): MenuModule[] {
  const modules = access.ndTech ? ND_TECH_MODULES : access.field ? FIELD_MODULES : access.customer ? CUSTOMER_MODULES : MODULES;
  const placed = modules.flatMap((m) => m.pages.flatMap((p) => p.tabs));
  const placedDs = new Set([...placed.flatMap((t) => ("ds" in t.gate ? [t.gate.ds] : [])), "visit"]);
  const fsmAllowed = new Set(access.fsm);
  const dsAllowed = new Set(access.ds.map((d) => d.key));
  const open = (gate: Gate) =>
    "fsm" in gate ? fsmAllowed.has(gate.fsm) : "ds" in gate ? dsAllowed.has(gate.ds) : "home" in gate ? !!access.home : access.visits;
  const extra: MenuPage[] = access.ds
    .filter((d) => !placedDs.has(d.key))
    .map((d) => ({ label: d.label, hint: "Added for this client", tabs: [{ label: d.label, href: d.href, gate: { ds: d.key } }] }));
  return modules.map((m) => ({
    ...m,
    pages: [...m.pages, ...(m.key === "home" ? extra : [])]
      .map((p) => ({ ...p, tabs: p.tabs.filter((t) => open(t.gate)) }))
      .filter((p) => p.tabs.length > 0),
  })).filter((m) => m.pages.length > 0);
}

const owns = (href: string, pathname: string) => pathname === href || pathname.startsWith(`${href}/`);

/** The entry of a module's menu to mark as open: a list that is part of its address ("?tab=removal") before the page itself. */
export function openEntry(mod: MenuModule, pathname: string, params: { get(name: string): string | null }) {
  const list = mod.pages
    .flatMap((p) => p.tabs)
    .find(({ href }) => {
      const [path, query] = href.split("?");
      return query && path === pathname && [...new URLSearchParams(query)].every(([k, v]) => params.get(k) === v);
    });
  return (list ?? placeOf([mod], pathname)?.tab)?.href;
}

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
