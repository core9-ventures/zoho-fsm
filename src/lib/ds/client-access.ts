/**
 * Who may open which client, and which of its fleets (old portal: server.js `effective`). Pure, safe in the browser.
 *
 * - Core9 staff (by email domain) see every client and every fleet.
 * - Anyone else is a client's own user: only the clients ticked for them, and in each only the fleets ticked for them.
 *   Nothing ticked = nothing shown. They are never an admin and never manage users.
 *
 * The fleet limit itself is enforced by lib/ds/db.ts (ds-job did it with RLS), so no page can forget it.
 */
import { effectivePerms, type Perm } from "./permissions";
import { isAdminRole, type AppRole } from "./roles";
import { keyOf, type ClientKey } from "./clients";

/** Stands for vehicles with no fleet type in the register. */
export const NO_FLEET = "(none)";

/** Fleet names repeat between clients, so a tick is stored with its client's legacy key: "ul:Primary". */
export const fleetKey = (client: ClientKey, fleet: string) => `${keyOf(client)}:${fleet}`;

/** The fleets ticked for one client. */
export const fleetsOf = (client: ClientKey, keys: readonly string[]) => {
  const key = keyOf(client);
  return keys.filter((k) => k.startsWith(`${key}:`)).map((k) => k.slice(key.length + 1));
};

type NamedClient = { id: string; name: string; key?: string | null };

/** On "All clients" a fleet goes by its client's name too ("Magnum: Primary"), because fleet names repeat. */
export const fleetLabel = (client: NamedClient, fleet: string) => `${client.name}: ${fleet}`;

/** The stored tick of a fleet as the box names it: of the open client, or of the client named in it on "All clients". */
export function tickOf(open: NamedClient & { ids?: string[] }, clients: readonly NamedClient[], choice: string) {
  if (!open.ids) return fleetKey(open, choice);
  const c = clients.find((x) => choice.startsWith(fleetLabel(x, "")));
  return c ? fleetKey(c, choice.slice(fleetLabel(c, "").length)) : choice;
}

export const isCore9Email = (email: string, domains: readonly string[]) =>
  domains.includes(email.trim().toLowerCase().split("@")[1] ?? "");

/**
 * FSM merge: the email domains that count as Core9 for this person. FSM's own staff (Super Admin, Admin, Dispatcher)
 * always do; a customer login never does; the DriveSense roles go by email domain. Used by the sign-in (lib/ds/auth)
 * and by the Users page, so the page always shows the access a person really has.
 */
export const FSM_STAFF_ROLES = ["SUPER_ADMIN", "ADMIN", "DISPATCHER"];
export const core9DomainsFor = (fsmRole: string, email: string, domains: readonly string[]): readonly string[] =>
  FSM_STAFF_ROLES.includes(fsmRole)
    ? [email.trim().toLowerCase().split("@")[1] ?? ""]
    : fsmRole === "CUSTOMER"
      ? []
      : domains;

/** What only Core9 staff may hold: managing people, and the admin tools. */
export const CORE9_ONLY: Perm[] = ["users", "approve"];

type Account = {
  email: string;
  role: AppRole;
  perms: readonly string[];
  permsCustom: boolean;
  clients: readonly string[];
  fleets: readonly string[];
};

export function accessOf(u: Account, core9Domains: readonly string[], allClients: readonly string[]) {
  if (isCore9Email(u.email, core9Domains))
    return {
      core9: true,
      role: u.role,
      perms: effectivePerms(u.role, u.perms, u.permsCustom),
      clients: [...allClients],
      /** null = every fleet. */
      fleets: (client?: ClientKey): string[] | null => {
        void client;
        return null;
      },
    };
  const role: AppRole = isAdminRole(u.role) ? "VIEWER" : u.role;
  return {
    core9: false,
    role,
    perms: effectivePerms(role, u.perms, u.permsCustom).filter((p) => !CORE9_ONLY.includes(p)),
    clients: allClients.filter((c) => u.clients.includes(c)),
    fleets: (client: ClientKey): string[] | null => fleetsOf(client, u.fleets),
  };
}
