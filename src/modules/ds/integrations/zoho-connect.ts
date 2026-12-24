import "server-only";
// ds-port: `clientId` in this file is always the Zoho OAuth client id (the key sealed connections use), never a
// DriveSense client; do not run the codemod's clientId rule on it again.
import { withAuditNote, type AppDb, type ClientScope } from "@/lib/ds/db";
import { BadRequestError } from "@/lib/ds/errors";
import { open, seal } from "@/lib/ds/secret-box";
import { envCreds, ZOHO_DCS, type ZohoCreds } from "./zoho";

/**
 * Connect Zoho Desk from the portal (Admin › Job Tracker & Zoho) instead of the server's .env: a Super Admin enters the
 * data centre, Client ID, Client Secret and a Self Client code (scope Desk.tickets.READ,Desk.search.READ,Desk.basic.READ). The portal
 * exchanges the code for a refresh token, finds the Desk organization, and keeps everything encrypted (secret-box) in
 * the client's settings. Secrets never go back to the browser or into the activity log.
 */
const CONN = "zoho_connection";
const PENDING = "zoho_pending";

type Stored = ZohoCreds & { orgName: string; connectedAt: string; connectedBy: string };
type Pending = Omit<ZohoCreds, "orgId"> & { orgs: { id: string; name: string }[]; until: number };

async function getSealed<T>(db: AppDb, key: string): Promise<T | null> {
  const row = await db.customerSetting.findFirst({ where: { key } });
  return open<T>((row?.value as { sealed?: string } | null)?.sealed);
}
async function putSealed(db: AppDb, client: ClientScope, key: string, value: unknown) {
  const v = { sealed: seal(value) };
  const row = await db.customerSetting.findFirst({ where: { key } });
  if (row) await db.customerSetting.update({ where: { id: row.id }, data: { value: v } });
  else await db.customerSetting.create({ data: { companyId: client.companyId, customerId: client.id, key, value: v } });
}
/**
 * Empties a saved value. Not a delete: settings are soft-deleted, and a soft-deleted row would still block saving the
 * same key again (unique per client), so Disconnect followed by Connect would fail.
 */
async function clearSealed(db: AppDb, keys: string[]) {
  await db.customerSetting.updateMany({ where: { key: { in: keys } }, data: { value: {} } });
}

/** The credentials to use: the server's .env if set (applies to every client), else this client's saved connection. */
export async function zohoCreds(db: AppDb): Promise<ZohoCreds | null> {
  const env = envCreds();
  if (env) return env;
  const s = await getSealed<Stored>(db, CONN);
  return s
    ? { dc: s.dc, clientId: s.clientId, clientSecret: s.clientSecret, refreshToken: s.refreshToken, orgId: s.orgId }
    : null;
}

/** What the admin page may show (no secrets). */
export async function zohoConnection(db: AppDb) {
  if (envCreds())
    return {
      source: "server" as const,
      orgName: null,
      orgId: envCreds()!.orgId,
      clientIdEnd: null,
      connectedAt: null,
      connectedBy: null,
      pendingOrgs: null,
    };
  const s = await getSealed<Stored>(db, CONN);
  const p = await getSealed<Pending>(db, PENDING);
  return {
    source: s ? ("portal" as const) : null,
    orgName: s?.orgName ?? null,
    orgId: s?.orgId ?? null,
    clientIdEnd: s ? s.clientId.slice(-4) : null,
    connectedAt: s?.connectedAt ?? null,
    connectedBy: s?.connectedBy ?? null,
    pendingOrgs: p && p.until > Date.now() ? p.orgs : null,
  };
}

const TOKEN_ERRORS: Record<string, string> = {
  invalid_code: "The code has expired or was already used. Generate a new code in the Zoho Self Client and try again.",
  invalid_client:
    "Zoho did not recognise this Client ID for the chosen data centre. Check the Client ID and the data centre.",
  invalid_client_secret: "The Client Secret is not right for this Client ID.",
};

export type ConnectInput = { dc: string; clientId: string; clientSecret: string; code: string };

/**
 * Exchanges the code and finds the Desk organization. One organization: connected right away. Several: they are
 * returned for the admin to choose (chooseZohoOrg), kept encrypted for 30 minutes meanwhile.
 */
export async function connectZoho(db: AppDb, client: ClientScope, by: string, input: ConnectInput) {
  if (!ZOHO_DCS.includes(input.dc as (typeof ZOHO_DCS)[number])) throw new BadRequestError("Choose the data centre.");
  const q = new URLSearchParams({
    grant_type: "authorization_code",
    client_id: input.clientId,
    client_secret: input.clientSecret,
    code: input.code,
  });
  const r = await fetch(`https://accounts.zoho.${input.dc}/oauth/v2/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: q,
  });
  const j = (await r.json().catch(() => ({}))) as { access_token?: string; refresh_token?: string; error?: string };
  if (!j.refresh_token || !j.access_token)
    throw new BadRequestError(
      TOKEN_ERRORS[j.error ?? ""] ??
        `Zoho did not accept the code (${j.error ?? `HTTP ${r.status}`}). Check the values and generate a new code.`,
    );
  const o = await fetch(`https://desk.zoho.${input.dc}/api/v1/organizations`, {
    headers: { Authorization: `Zoho-oauthtoken ${j.access_token}` },
  });
  const oj = (await o.json().catch(() => ({}))) as {
    data?: { id: string | number; companyName?: string }[];
    message?: string;
  };
  const orgs = (oj.data ?? []).map((x) => ({ id: String(x.id), name: String(x.companyName ?? x.id) }));
  const base = {
    dc: input.dc,
    clientId: input.clientId,
    clientSecret: input.clientSecret,
    refreshToken: j.refresh_token,
  };
  if (orgs.length === 1) {
    await save(db, client, by, { ...base, orgId: orgs[0].id }, orgs[0].name);
    return { connected: true as const, orgName: orgs[0].name };
  }
  // Several organizations: the admin chooses. None listed (usually the code lacks Desk.basic.READ, which the
  // organization list needs): the admin types the Org ID, checked with a ticket search before it is saved.
  await putSealed(db, client, PENDING, { ...base, orgs, until: Date.now() + 30 * 60_000 } satisfies Pending);
  return orgs.length
    ? { connected: false as const, orgs }
    : { connected: false as const, orgs: [], needOrgId: true as const, reason: oj.message ?? null };
}

/**
 * Finish a connection: an organization from the list, or (when the list could not be read) an Org ID typed by the
 * admin from Zoho Desk › Setup › Developer Space › API, which is checked with a one-ticket search first.
 */
export async function chooseZohoOrg(db: AppDb, client: ClientScope, by: string, orgId: string) {
  const p = await getSealed<Pending>(db, PENDING);
  if (!p || p.until < Date.now())
    throw new BadRequestError("This step has expired. Enter the details and a new code again.");
  const creds = { dc: p.dc, clientId: p.clientId, clientSecret: p.clientSecret, refreshToken: p.refreshToken, orgId };
  let orgName: string;
  if (p.orgs.length) {
    const org = p.orgs.find((x) => x.id === orgId);
    if (!org) throw new BadRequestError("Choose one of the listed organizations.");
    orgName = org.name;
  } else {
    if (!/^\d{3,20}$/.test(orgId))
      throw new BadRequestError("The Org ID is a number (Zoho Desk › Setup › Developer Space › API).");
    await checkOrg(creds);
    orgName = `Org ${orgId}`;
  }
  await save(db, client, by, creds, orgName);
  return { connected: true as const, orgName };
}

/** One read-only ticket search with these credentials, so a wrong Org ID is caught before it is saved. */
async function checkOrg(c: ZohoCreds) {
  const t = await fetch(`https://accounts.zoho.${c.dc}/oauth/v2/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      client_id: c.clientId,
      client_secret: c.clientSecret,
      refresh_token: c.refreshToken,
    }),
  });
  const tj = (await t.json().catch(() => ({}))) as { access_token?: string; error?: string };
  if (!tj.access_token)
    throw new BadRequestError(`Zoho sign-in failed (${tj.error ?? t.status}). Connect again with a new code.`);
  const r = await fetch(`https://desk.zoho.${c.dc}/api/v1/tickets/search?subject=*tamp*&limit=1`, {
    headers: { Authorization: `Zoho-oauthtoken ${tj.access_token}`, orgId: c.orgId },
  });
  if (r.ok || r.status === 204) return;
  const j = (await r.json().catch(() => ({}))) as { message?: string; errorCode?: string };
  throw new BadRequestError(
    `Zoho did not accept this Org ID for ticket search (${j.message ?? j.errorCode ?? `HTTP ${r.status}`}). Check the Org ID in Zoho Desk › Setup › Developer Space › API.`,
  );
}

async function save(db: AppDb, client: ClientScope, by: string, creds: ZohoCreds, orgName: string) {
  await withAuditNote({ action: "Connected Zoho Desk", label: orgName, byName: by }, async () => {
    await putSealed(db, client, CONN, {
      ...creds,
      orgName,
      connectedAt: new Date().toISOString(),
      connectedBy: by,
    } satisfies Stored);
    await clearSealed(db, [PENDING]);
    return null;
  });
}

/** Remove the saved connection (the .env settings, if any, are not touched). */
export async function disconnectZoho(db: AppDb, by: string) {
  await withAuditNote({ action: "Disconnected Zoho Desk", label: "Zoho Desk", byName: by }, () =>
    clearSealed(db, [CONN, PENDING]),
  );
}
