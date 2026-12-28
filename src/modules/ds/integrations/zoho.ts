import "server-only";
import { createHash } from "node:crypto";
import { createDb, systemDb, tenantContext, withAuditNote, type AppDb } from "@/lib/ds/db";
import { BadRequestError } from "@/lib/ds/errors";
import { logger } from "@/lib/ds/logger";
import { readLast, saveLast, type JobsClient } from "./jobtracker";
import { movedOutOf } from "./moved";
import { zohoCreds } from "./zoho-connect";

/**
 * Zoho Desk → tampering reports (old portal server/lib/zoho.js, 10 Dec 2026 update). Server side only: the browser
 * never talks to Zoho and never sees ticket text or links. On when ZOHO_CLIENT_ID, ZOHO_CLIENT_SECRET,
 * ZOHO_REFRESH_TOKEN and ZOHO_ORG_ID are set (docs/INTEGRATIONS.md).
 * Stored per report: date, closed date, status, vehicle, tampered parts, incident or follow-up — what the portal
 * already shows. Report ids match the history files (rep- + sha1("zd-" + ticket number)), so nothing is added twice.
 */
const E = process.env;
const cfg = () => ({
  include: new RegExp(E.ZOHO_INCLUDE || "unilever", "i"),
  exclude: new RegExp(E.ZOHO_EXCLUDE || "wall'?s|magnum|nestl|allied|non-dedicated", "i"),
  since: E.ZOHO_SINCE || "2026-11-10",
});
/** How often Zoho is checked: every 10 minutes unless ZOHO_SYNC_MINUTES says otherwise (not less than 5). */
export const zohoEveryMinutes = () => Math.max(5, Number(E.ZOHO_SYNC_MINUTES) || 10);

/** What it takes to read a client's Zoho Desk. Comes from .env, or from the connection saved in the portal. */
// `clientId` here is the Zoho OAuth client id (not a DriveSense client), and the key sealed connections were saved with.
export type ZohoCreds = { dc: string; clientId: string; clientSecret: string; refreshToken: string; orgId: string }; // ds-port: keep
export const ZOHO_DCS = ["com", "eu", "in", "com.au", "jp", "ca", "sa", "com.cn"] as const;

/** Credentials from the server's .env (all four set), else null. */
export function envCreds(): ZohoCreds | null {
  if (!(E.ZOHO_CLIENT_ID && E.ZOHO_CLIENT_SECRET && E.ZOHO_REFRESH_TOKEN && E.ZOHO_ORG_ID)) return null;
  return {
    dc: E.ZOHO_DC || "com",
    clientId: E.ZOHO_CLIENT_ID, // ds-port: keep
    clientSecret: E.ZOHO_CLIENT_SECRET,
    refreshToken: E.ZOHO_REFRESH_TOKEN,
    orgId: E.ZOHO_ORG_ID,
  };
}
/** .env credentials are on for every client (old behaviour); others connect in Admin › Job Tracker & Zoho. */
export const zohoEnabled = () => !!envCreds();

const tokens = new Map<string, { tok: string; until: number }>();
async function token(c: ZohoCreds) {
  const k = `${c.dc}|${c.clientId}|${c.refreshToken.slice(-8)}`;
  const hit = tokens.get(k);
  if (hit && Date.now() < hit.until) return hit.tok;
  const q = new URLSearchParams({
    refresh_token: c.refreshToken,
    client_id: c.clientId,
    client_secret: c.clientSecret,
    grant_type: "refresh_token",
  });
  const r = await fetch(`https://accounts.zoho.${c.dc}/oauth/v2/token?${q}`, { method: "POST" });
  const j = (await r.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error?: string };
  if (!j.access_token)
    throw new Error(
      `Zoho sign-in failed: ${j.error || r.status}. Connect Zoho again in Admin › Job Tracker & Zoho (or check the ZOHO_* settings).`,
    );
  tokens.set(k, { tok: j.access_token, until: Date.now() + ((j.expires_in || 3600) - 120) * 1000 });
  return j.access_token;
}

type ZTicket = {
  ticketNumber: string | number;
  subject?: string;
  status?: string;
  createdTime?: string;
  modifiedTime?: string;
  closedTime?: string | null;
};

/** The module a Zoho ticket belongs to (issue 17): tampering → Tampering cases, service/redo → Service, installation or
 * removal → Installation, device fault → Repair. Tickets that are none of these are not brought in. */
export type TicketCategory = "Tampering" | "Service" | "Installation" | "Repair";
export function categoryOf(subject: string): TicketCategory | null {
  const s = String(subject);
  if (/tamp|temper/i.test(s)) return "Tampering";
  if (/\b(re-?install\w*|install\w*|removal|remov\w*|replac\w*|dismantl\w*|new vehicle)\b/i.test(s))
    return "Installation";
  if (
    /\b(fault\w*|repair\w*|not working|not responding|offline|no data|dead|device (issue|problem|down)|camera (issue|problem|not))\b/i.test(
      s,
    )
  )
    return "Repair";
  if (/\b(service\w*|redo|re-?visit|maintenance|inspection|calibrat\w*|coiling)\b/i.test(s)) return "Service";
  return null;
}
async function search(creds: ZohoCreds, subject: string, from: number): Promise<ZTicket[]> {
  const c = cfg();
  const q = new URLSearchParams({
    subject,
    limit: "100",
    from: String(from),
    sortBy: "createdTime",
    createdTimeRange: `${c.since}T00:00:00.000Z,${new Date(Date.now() + 864e5).toISOString().slice(0, 10)}T23:59:59.000Z`,
  });
  const r = await fetch(`https://desk.zoho.${creds.dc}/api/v1/tickets/search?${q}`, {
    headers: { Authorization: `Zoho-oauthtoken ${await token(creds)}`, orgId: creds.orgId },
  });
  if (r.status === 204) return [];
  const j = (await r.json().catch(() => ({}))) as { data?: ZTicket[]; message?: string };
  if (!r.ok) throw new Error(`Zoho search failed: ${j.message || r.status}`);
  return j.data ?? [];
}

/** Tickets changed since `since` (an ISO time): new ones, status changes and closures. */
async function searchModified(creds: ZohoCreds, since: string): Promise<ZTicket[]> {
  const out: ZTicket[] = [];
  const until = new Date(Date.now() + 36e5).toISOString();
  for (let from = 0; from < 3000; from += 100) {
    const q = new URLSearchParams({
      limit: "100",
      from: String(from),
      sortBy: "modifiedTime",
      modifiedTimeRange: `${since},${until}`,
    });
    const r = await fetch(`https://desk.zoho.${creds.dc}/api/v1/tickets/search?${q}`, {
      headers: { Authorization: `Zoho-oauthtoken ${await token(creds)}`, orgId: creds.orgId },
    });
    if (r.status === 204) break;
    const j = (await r.json().catch(() => ({}))) as { data?: ZTicket[]; message?: string };
    if (!r.ok) throw new Error(`Zoho search failed: ${j.message || r.status}`);
    out.push(...(j.data ?? []));
    if ((j.data ?? []).length < 100) break;
  }
  return out;
}

export const repId = (no: string | number) => `rep-${createHash("sha1").update(`zd-${no}`).digest("hex").slice(0, 8)}`;
const PLATE = /\b([A-Z]{1,4})[\s-]?(\d{3,4})\b/g;
export function plateOf(subject: string, known: Set<string>) {
  const cands = [...String(subject).toUpperCase().matchAll(PLATE)]
    .map((m) => ({ plate: `${m[1]}-${m[2]}`, vid: m[1] + m[2] }))
    .filter((c) => !/^(UL|P|S)$/.test(c.plate.split("-")[0]));
  return cands.find((c) => known.has(c.vid)) ?? cands[0] ?? null;
}
export function partsOf(subject: string) {
  const s = subject.toUpperCase();
  const out: string[] = [];
  if (s.includes("BACK CAMERA") || s.includes("REAR CAMERA")) out.push("Back Camera Wiring");
  if (s.includes("DSM")) out.push("DSM Cam");
  if (s.includes("POWER CABLE") || s.includes("FUSE")) out.push("Power Wire");
  if (s.includes("DEVICE DISPLACED")) out.push("Main Wiring");
  return out;
}

type Report = {
  category: TicketCategory;
  code: string;
  date: string;
  closed: string;
  status: string;
  plate: string;
  vid: string;
  tampering: string[];
  kind: string;
  parent: string;
};

/** The reports to add or update from these tickets (pure; legacy syncZoho's rules). */
export function reportsFrom(
  tickets: ZTicket[],
  existing: { code: string; vid: string | null; kind: string; parent: string | null; status: string; closed: string }[],
  known: Set<string>,
) {
  const c = cfg();
  const byCode = new Map(existing.map((t) => [t.code, t]));
  const all = existing.map((t) => ({ id: t.code, vid: t.vid, kind: t.kind, parent: t.parent }));
  const add: Report[] = [];
  const update: { code: string; plate: string; status: string; closed: string }[] = [];
  for (const t of [...tickets].sort((a, b) => String(a.createdTime).localeCompare(String(b.createdTime)))) {
    const subj = String(t.subject ?? "");
    if (/^recall:/i.test(subj) || /temperature/i.test(subj) || c.exclude.test(subj)) continue;
    const p = plateOf(subj, known);
    if (!p) continue;
    if (!c.include.test(subj) && !known.has(p.vid)) continue;
    const category = categoryOf(subj);
    if (!category) continue;
    const code = repId(t.ticketNumber);
    const st = /closed/i.test(String(t.status)) ? "Closed" : "Open";
    const cl = t.closedTime ? String(t.closedTime).slice(0, 10) : "";
    const ex = byCode.get(code);
    if (ex) {
      if (ex.status !== st || ex.closed !== cl) update.push({ code, plate: p.plate, status: st, closed: cl });
      continue;
    }
    if (add.some((a) => a.code === code)) continue;
    const follow = category === "Tampering" && /charges|^\s*(re|fw|fwd)\s*:/i.test(subj);
    const parent = follow
      ? ([...all].reverse().find((x) => x.vid === p.vid && x.kind === "Incident" && !x.parent)?.id ?? "")
      : "";
    const rep: Report = {
      category,
      code,
      date: String(t.createdTime).slice(0, 10),
      closed: cl,
      status: st,
      plate: p.plate,
      vid: p.vid,
      tampering: category === "Tampering" ? partsOf(subj) : [],
      kind: follow ? "Follow-up" : "Incident",
      parent,
    };
    add.push(rep);
    all.push({ id: code, vid: rep.vid, kind: rep.kind, parent: rep.parent });
  }
  return { add, update };
}

/** v 2 = checks by modified time and brings in every ticket type; older summaries mean the first full catch-up is due. */
export type ZohoSummary = { added: number; updated: number; plates: string[]; at: string; v?: number };

const day = (s: string) => (s ? new Date(`${s}T00:00:00Z`) : null);
const iso = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : "");

/**
 * Ask Zoho for every ticket changed since the last successful check (a half-hour of overlap, so nothing slips through),
 * then add the new ones and update status and closing date of the others (db must be the client's context). The very
 * first check catches up from ZOHO_SINCE. Runs every few minutes, so a ticket closed in Zoho shows Closed here soon after.
 */
export async function syncZoho(db: AppDb, client: JobsClient): Promise<ZohoSummary> {
  const creds = await zohoCreds(db);
  if (!creds) throw new BadRequestError("Zoho is not connected yet. Connect it in Admin › Job Tracker & Zoho.");
  const moved = await movedOutOf(client);
  const fields = { code: true, vid: true, kind: true, parent: true, status: true, closed: true, customerId: true } as const;
  const [vehicles, ownTickets, movedTickets] = await Promise.all([
    db.vehicle.findMany({ select: { code: true } }),
    db.ticket.findMany({ select: fields }),
    systemDb("tickets of vehicles moved to another client").ticket.findMany({
      where: { customerId: { in: moved.clients.map((c) => c.id) }, vid: { in: moved.ids } },
      select: fields,
    }),
  ]);
  const existing = [...movedTickets, ...ownTickets];
  const mine = new Set(vehicles.map((v) => v.code));
  const homeOf = (vid: string) => (mine.has(vid) ? client : moved.homeOf(vid));
  const prev = await readLast<ZohoSummary>(db, "zoho_last");
  const since =
    prev?.v === 2 && prev.at
      ? new Date(Date.parse(prev.at) - 30 * 60_000).toISOString()
      : `${cfg().since}T00:00:00.000Z`;
  const seen = new Map<string, ZTicket>();
  try {
    for (const t of await searchModified(creds, since)) seen.set(String(t.ticketNumber), t);
  } catch (err) {
    // Zoho refused the by-modified-time search: keep the tampering reports coming with the older by-subject search.
    logger.warn({ err: String(err) }, "zoho.modified_search_failed");
    for (const term of ["*tamp*", "*temper*"])
      for (let from = 0; from < 1000; from += 100) {
        const rows = await search(creds, term, from);
        for (const t of rows) seen.set(String(t.ticketNumber), t);
        if (rows.length < 100) break;
      }
  }
  const { add, update } = reportsFrom(
    [...seen.values()],
    existing.map((t) => ({ ...t, closed: iso(t.closed) })),
    new Set([...mine, ...moved.ids]),
  );
  // The client itself, then the clients its moved vehicles are at now.
  const holder = new Map(existing.map((t) => [t.code, t.customerId]));
  for (const c of [client, ...moved.clients]) {
    const fresh = add.filter((r) => homeOf(r.vid).id === c.id);
    const changed = update.filter((u) => holder.get(u.code) === c.id);
    if (!fresh.length && !changed.length) continue;
    const at = c.id === client.id ? db : createDb(tenantContext(c, null, null));
    await withAuditNote(
      { action: "Synced tickets from Zoho", label: `${fresh.length} new, ${changed.length} changed`, byName: "Zoho" },
      () =>
        at.$withTx(async () => {
          for (const r of fresh)
            await at.ticket.create({
              data: {
                ...r,
                companyId: c.companyId,
                customerId: c.id,
                date: day(r.date)!, closed: day(r.closed), parent: r.parent || null },
            });
          for (const u of changed)
            await at.ticket.updateMany({ where: { code: u.code }, data: { status: u.status, closed: day(u.closed) } });
          return null;
        }),
    );
  }
  const summary: ZohoSummary = {
    added: add.length,
    updated: update.length,
    plates: [...add.map((r) => r.plate), ...update.map((u) => u.plate)],
    at: new Date().toISOString(),
    v: 2,
  };
  await saveLast(db, client, "zoho_last", summary);
  return summary;
}
