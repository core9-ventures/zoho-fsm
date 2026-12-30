/**
 * The people who can sign in to DriveSense (Hetu's user list) → accounts for this portal, one client at a time.
 * Pure, so it is unit-tested; hetu-people.service.ts reads the list and saves the accounts.
 *
 * - Someone with a Core9 email is Core9 staff; everyone else is a client's own person.
 * - A client's person gets the open client only, and in it only the fleets that are theirs in Hetu.
 * - Nobody becomes an admin this way.
 */
import { fleetKey, isCore9Email } from "@/lib/ds/client-access";
import { CLIENT_TITLE } from "@/lib/ds/role-titles";
import { groupTarget, type Account } from "@/modules/ds/importer/fleet-export";

export type HetuUserRow = {
  UserId: number;
  UserName: string | null;
  FirstName: string | null;
  LastName: string | null;
  Email: string | null;
  RoleName: string | null;
  LastLogin: Date | string | null;
};
export type HetuGroupRow = { UserId: number; Name: string | null };

/** Read-only, and only what an account needs: never the password column. */
export const HETU_USERS_SQL = `SELECT u.UserId, u.UserName, u.FirstName, u.LastName, u.Email, u.RoleName, l.LastLogin
FROM dbo.VUser u LEFT JOIN (SELECT UserID, MAX(LoginTime) AS LastLogin FROM dbo.vLoginLog GROUP BY UserID) l ON l.UserID = u.UserId
WHERE u.IsActive = 'Y' AND u.IsMainRole = 'Y'`;
export const HETU_USER_GROUPS_SQL = "SELECT UserId, Name FROM dbo.vUserCompany WHERE Enabled = 'Y'";

export type HetuPerson = {
  /** The email, or "login:<user name>" for someone without one of their own. */
  id: string;
  /** "" when their login carries an address that many logins share. */
  email: string;
  /** That shared address: it still tells whose person this is. */
  sharedEmail?: string;
  name: string;
  /** Their role in Hetu, as it is called there. */
  role: string;
  /** "2026-12-01", or null when never. */
  lastLogin: string | null;
  groups: { account: Account; name: string }[];
};

const EMAIL = /^[^\s@,;]+@[^\s@,;]+\.[a-z]{2,}$/;
const emailIn = (...values: (string | null)[]) =>
  values.map((v) => (v ?? "").trim().toLowerCase().replace(/[,;.\s]+$/, "")).find((v) => EMAIL.test(v));
const plain = (s: string) => s.normalize("NFD").toLowerCase().replace(/[^a-z0-9]/g, "");

/** One address on more logins than this is a stand-in, not one person with a few logins. */
const OWN_LOGINS = 3;

/** One entry per email; `noEmail` counts the logins without one (an account here needs an email). */
export function hetuPeople(reads: { account: Account; users: HetuUserRow[]; groups: HetuGroupRow[] }[]) {
  const by = new Map<string, HetuPerson>();
  let noEmail = 0;
  const uses = new Map<string, number>();
  for (const { users } of reads)
    for (const u of users) {
      const e = emailIn(u.Email, u.UserName);
      if (e) uses.set(e, (uses.get(e) ?? 0) + 1);
    }
  for (const { account, users, groups } of reads) {
    const names = new Map<number, string[]>();
    for (const g of groups) if (g.Name) names.set(g.UserId, [...(names.get(g.UserId) ?? []), g.Name.trim()]);
    for (const u of users) {
      const email = emailIn(u.Email, u.UserName);
      if (!email) {
        noEmail++;
        continue;
      }
      const day = u.LastLogin ? new Date(u.LastLogin) : null;
      const lastLogin = day && !Number.isNaN(day.getTime()) ? day.toISOString().slice(0, 10) : null;
      const name = [u.FirstName, u.LastName].map((s) => s?.trim()).filter(Boolean).join(" ");
      const shared = (uses.get(email) ?? 0) > OWN_LOGINS;
      const id = shared ? `login:${(u.UserName ?? "").trim().toLowerCase() || `${account}-${u.UserId}`}` : email;
      const p: HetuPerson =
        by.get(id) ??
        { id, email: shared ? "" : email, ...(shared && { sharedEmail: email }), name: "", role: "", lastLogin: null, groups: [] };
      if (name.length > 1 && !p.name) p.name = name.slice(0, 120);
      // The login used last says best what the person does.
      if (!p.role || (lastLogin ?? "") > (p.lastLogin ?? "")) p.role = u.RoleName?.trim() ?? "";
      if ((lastLogin ?? "") > (p.lastLogin ?? "")) p.lastLogin = lastLogin;
      for (const n of names.get(u.UserId) ?? [])
        if (!p.groups.some((g) => g.account === account && g.name === n)) p.groups.push({ account, name: n });
      by.set(id, p);
    }
  }
  const people = [...by.values()].map((p) => ({ ...p, name: p.name || p.email.split("@")[0] || p.id.slice("login:".length) }));
  return { people: people.sort((a, b) => a.name.localeCompare(b.name)), noEmail };
}

/** A person's Hetu groups as ticks on this client's fleets. A group the register does not know gives nothing. */
export function fleetTicks(p: HetuPerson, client: { key: string; fleets: string[] }): string[] {
  const mine = new Set(
    p.groups.filter((g) => groupTarget(g.name, g.account)?.customerId === client.key).map((g) => plain(g.name)),
  );
  return client.fleets.filter((f) => mine.has(plain(f))).map((f) => fleetKey(client.key, f));
}

/** Core9's departments by the word in the Hetu role; the smallest level of each. No match: may only look. */
const DEPARTMENT: [RegExp, string][] = [
  [/safety|health|monitor|route/i, "Control_Tower_Team"],
  [/support/i, "Support_Team"],
  [/operation/i, "Field Operations_Team"],
  [/dev|test/i, "Dev_Team"],
  [/ai_|data/i, "Data_Analytics_Team"],
  [/marketing/i, "Business_Development_Team"],
];
export const core9Title = (role: string) => DEPARTMENT.find(([r]) => r.test(role))?.[1] ?? null;

export type Existing = { email: string; clients: readonly string[]; fleets: readonly string[] };
export type Suggestion = {
  id: string;
  /** "" = they need an email of their own first. */
  email: string;
  name: string;
  hetuRole: string;
  lastLogin: string | null;
  roleTitle: string | null;
  fleets: string[];
  /** new = no account yet; add = has one, without this client; have = nothing to do. */
  state: "new" | "add" | "have";
  /** Ticked when the list opens. */
  tick: boolean;
  /** Why it is not ticked. */
  why: string;
};

const DAY = 86_400_000;
/** Signed in to DriveSense this recently counts as still using it. */
export const RECENT_DAYS = 90;
const recent = (p: HetuPerson, now: Date) =>
  !!p.lastLogin && now.getTime() - Date.parse(p.lastLogin) <= RECENT_DAYS * DAY;

/** Core9's own people. They see every client, so there is no client or fleet to choose. */
export function core9People(people: HetuPerson[], domains: readonly string[], existing: Existing[], now: Date): Suggestion[] {
  const have = new Set(existing.map((e) => e.email.toLowerCase()));
  return people
    .filter((p) => isCore9Email(p.email || (p.sharedEmail ?? ""), domains))
    // Those still using DriveSense first.
    .sort((a, b) => Number(recent(b, now)) - Number(recent(a, now)))
    .map((p) => {
      const known = have.has(p.email);
      const on = recent(p, now);
      return {
        id: p.id, email: p.email, name: p.name, hetuRole: p.role, lastLogin: p.lastLogin, roleTitle: core9Title(p.role), fleets: [],
        state: known ? "have" : "new",
        tick: !known && on && !!p.email,
        why: known || on ? "" : `Not signed in to DriveSense for ${RECENT_DAYS} days`,
      };
    });
}

type ListClient = { key: string; name: string; fleets: string[] };

/** Does the email's company name one of the clients ("someone@magnum….com")? */
const clientOfEmail = (email: string, clients: ListClient[]) => {
  const domain = plain(email.split("@")[1] ?? "");
  return clients.find((c) => {
    const word = plain(c.name.split(/[\s(.]/)[0]);
    return word.length > 2 && domain.includes(word);
  });
};

/** The people of one client: whoever holds its fleets in Hetu, and whoever has the client's own email. */
export function clientPeople(
  people: HetuPerson[],
  key: string,
  clients: ListClient[],
  domains: readonly string[],
  existing: Existing[],
  now: Date,
): Suggestion[] {
  const client = clients.find((c) => c.key === key);
  if (!client) return [];
  const have = new Map(existing.map((e) => [e.email.toLowerCase(), e]));
  return people.flatMap((p): Suggestion[] => {
    if (!p.email || isCore9Email(p.email, domains)) return [];
    const fleets = fleetTicks(p, client);
    const home = clientOfEmail(p.email, clients);
    if (!fleets.length && home?.key !== key) return [];
    const ex = have.get(p.email);
    const state = !ex ? "new" : ex.clients.includes(key) && fleets.every((f) => ex.fleets.includes(f)) ? "have" : "add";
    const why =
      state === "have" ? ""
      : home && home.key !== key ? `Email of ${home.name}`
      : !fleets.length ? "No fleet of this client found in DriveSense"
      : !recent(p, now) ? `Not signed in to DriveSense for ${RECENT_DAYS} days`
      : "";
    return [{
      id: p.id, email: p.email, name: p.name, hetuRole: p.role, lastLogin: p.lastLogin, roleTitle: CLIENT_TITLE, fleets, state,
      tick: state !== "have" && !why, why,
    }];
  });
}
