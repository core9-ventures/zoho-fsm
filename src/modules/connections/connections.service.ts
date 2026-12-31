import "server-only";
import { systemDb } from "@/lib/db";
import { testModel } from "@/lib/ds/ai";
import { open, seal } from "@/lib/ds/secret-box";
import { checkMail, mailSettings } from "@/lib/mail";
import { AppError, ForbiddenError, NotFoundError, ValidationError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { isTopAdmin } from "@/lib/roles";
import { refreshSavedSettings, withSaved } from "@/lib/saved-settings";
import { clientHetuToken, hetuAccounts, hetuRead, hetuSettings, jobsClient } from "@/modules/ds/integrations";
import { createHetuClient, HetuError, hetuToken, signInToDriveSense } from "@/modules/nd";
import { CONNECTIONS, connectionDef, mergeValues, type ConnectionCard, type ConnectionDef, type Values } from "./connections.defs";
import { pkTimeAgo } from "@/modules/nd/nd.source";
import { tryFiles } from "@/modules/tower/camera.source";
import { connectionRows } from "./connections.store";

/**
 * Settings, Connections: the logins of the systems this app reads from. They count for the whole app, are kept
 * encrypted, and a password never leaves the server again, not on the page, in an answer or in the log.
 */
export type Actor = { id: string; role: string; customRoleId: string | null; companyId: string | null; fullName: string };
export type TestResult = { ok: boolean; note: string };

/**
 * Super admins only. The logins serve every company of this app, so a company's own admin may only change them in the
 * company that uses them (the one with the DriveSense clients), or when there is just one company.
 */
export async function requireOwner(actor: Actor) {
  if (!isTopAdmin(actor)) throw new ForbiddenError("Only a super admin can see or change connections.");
  if (actor.role === "SUPER_ADMIN") return;
  const db = systemDb("connections: whose they are");
  const user = await db.customer.findFirst({
    where: { legacyId: jobsClient(), isActive: true },
    select: { companyId: true },
    orderBy: { createdAt: "asc" },
  });
  const mine = user ? user.companyId === actor.companyId : (await db.company.count({ where: { isActive: true } })) === 1;
  if (!mine) throw new ForbiddenError("Only the company that runs this app can change connections.");
}

function defOf(key: string): ConnectionDef {
  const def = connectionDef(key);
  if (!def) throw new NotFoundError("Connection");
  return def;
}

/** The API address of Hetu ends in /vehicle-openapi/; its documents show it without. */
function tidy(def: ConnectionDef, values: Values): Values {
  const { key } = def.fields[0];
  const url = values[key];
  if (!def.tokenOf || !url || /vehicle-openapi\/?$/i.test(url)) return values;
  return { ...values, [key]: `${url.replace(/\/+$/, "")}/vehicle-openapi/` };
}

/** Hetu with an account of this app's own. Otherwise its token is taken from DriveSense. */
const ownHetu = (def: ConnectionDef, v: Values) => !!def.pair && def.pair.every((k) => v[k]);
/** "hetu-ul" is the Hetu of the account "ul"; "hetu" alone is Nestlé Non Dedicated, which signs in to the DriveSense API. */
const accountOf = (def: ConnectionDef) => hetuAccounts().find((a) => `hetu-${a.key}` === def.key);

function tokenReady(def: ConnectionDef): boolean {
  if (def.key !== "hetu") return !!accountOf(def);
  const now = withSaved(process.env);
  return !!(now.DRIVESENSE_API_URL && now.DRIVESENSE_USERNAME && now.DRIVESENSE_PASSWORD);
}

async function tryHetu(def: ConnectionDef, v: Values): Promise<string> {
  const url = v[def.fields[0].key];
  if (ownHetu(def, v)) {
    const [appCid, appSecret] = def.pair!.map((k) => v[k]);
    const devices = await createHetuClient({ url, token: { kind: "login", loginPath: "sys/login", appCid, appSecret } }).check();
    return devices === null ? "Signed in to Hetu." : `Signed in to Hetu. ${devices.toLocaleString("en-US")} devices can be read.`;
  }
  if (!tokenReady(def)) throw new Error(`The token comes from ${def.tokenOf}, so connect that first.`);
  const account = accountOf(def);
  let end = "";
  const load = async () => {
    const borrowed = (await (account ? clientHetuToken(account.key) : hetuToken())).trim();
    // Enough to compare it with the one in DriveSense, and of no use to anyone else.
    end = borrowed.slice(-4);
    return borrowed;
  };
  const devices = await createHetuClient({ url, token: { kind: "borrow", load } }).check();
  // A token was found, but only an answer from Hetu shows that it is still good.
  if (devices === null) throw new Error(`${def.tokenOf} gave a token, but Hetu did not accept it. Check the API address.`);
  return `Connected with the token of ${def.tokenOf} (it ends in ${end}). ${devices.toLocaleString("en-US")} devices can be read.`;
}

/** Tries a login. Only reads, and the answer never holds a password. */
async function tryLogin(def: ConnectionDef, v: Values): Promise<string> {
  if (def.tokenOf) return tryHetu(def, v);
  switch (def.key) {
    case "drivesense":
      await signInToDriveSense({ url: v.DRIVESENSE_API_URL, username: v.DRIVESENSE_USERNAME, password: v.DRIVESENSE_PASSWORD });
      return "Signed in to DriveSense.";
    case "ai": {
      const ask = (base: string) => testModel({ base, model: v.LLM_MODEL, key: v.LLM_API_KEY ?? "", azure: v.LLM_AZURE === "1" });
      if (!v.LLM_BASE_URL_2) {
        await ask(v.LLM_BASE_URL);
        return "The model answered.";
      }
      const [first, second] = await Promise.allSettled([ask(v.LLM_BASE_URL), ask(v.LLM_BASE_URL_2)]);
      if (first.status === "rejected" && second.status === "rejected") throw first.reason;
      if (first.status === "rejected") return `The model answered at the second address. First address: ${plainError(first.reason)}`;
      if (second.status === "rejected") return `The model answered at the first address. Second address: ${plainError(second.reason)}`;
      return "The model answered at both addresses.";
    }
    case "files": {
      const works = await tryFiles(v.HETU_FILES_URL, pkTimeAgo(24 * 60));
      if (works === null) throw new Error("No DriveSense database lists an alert picture of the last 24 hours, so there is nothing to test with.");
      if (!works) throw new Error("The alert pictures cannot be opened at this address.");
      return "An alert picture can be opened.";
    }
    case "mail":
      await checkMail(mailSettings(v)!);
      return "Zoho answered. Use Send to me now in Scheduled emails to see a real email.";
    case "jobtracker": {
      const auth = v.JOBTRACKER_AUTH_HEADER;
      const r = await fetch(v.JOBTRACKER_EXPORT_URL, { headers: auth ? { Authorization: auth } : {}, signal: AbortSignal.timeout(60_000) });
      if (!r.ok) throw new Error(`The Job Tracker refused the link (${r.status}).`);
      const file = Buffer.from(await r.arrayBuffer());
      // Every .xlsx file starts with these two letters (it is a zip file).
      if (file.subarray(0, 2).toString("latin1") !== "PK") throw new Error("The link works, but it does not give an Excel file.");
      return "The Excel export can be downloaded.";
    }
    default: {
      const settings = hetuSettings(v, def.fields[0].key.replace(/_SERVER$/, ""));
      if (!settings) throw new Error("Fill in every field.");
      const [row] = await hetuRead<{ n: number }>(settings, "SELECT COUNT(*) AS n FROM dbo.VehicleList");
      return `Signed in to the database. ${Number(row?.n ?? 0).toLocaleString("en-US")} vehicles can be read.`;
    }
  }
}

/** What went wrong, in plain words. Unknown errors go to the log: they can name a server or a user. */
function plainError(err: unknown): string {
  const { code, name } = (err ?? {}) as { code?: string; name?: string };
  if (code === "ELOGIN") return "The database refused the login. Check the database, the user name and the password.";
  if (code === "ETIMEOUT" || name === "TimeoutError") return "No answer in time. Check the address, and that this server may reach it.";
  if (code === "ESOCKET" || code === "ENOTFOUND" || err instanceof TypeError) return "The address could not be reached. Check it, and that this server may reach it.";
  if (err instanceof AppError || err instanceof HetuError) return err.message;
  // Our own words above; anything with a code comes from a library.
  if (err instanceof Error && !code) return err.message;
  return "It did not work. The reason is in the server log.";
}

async function test(def: ConnectionDef, values: Values): Promise<TestResult> {
  try {
    return { ok: true, note: await tryLogin(def, values) };
  } catch (err) {
    logger.warn({ connection: def.key, code: (err as { code?: string })?.code }, "connection.test_failed");
    return { ok: false, note: plainError(err) };
  }
}

/** The login in use now: the saved one, else the server's own. Null when something is missing. */
function inUse(def: ConnectionDef): Values | null {
  const now = withSaved(process.env);
  const values = Object.fromEntries(def.fields.map((f) => [f.key, now[f.key] ?? ""]));
  // The server's own model can be one on Azure, which takes its key in another way.
  if (def.key === "ai") values.LLM_AZURE = now.LLM_AZURE ?? "";
  // One ADMS server can serve all three accounts.
  if (def.key.startsWith("adms-")) values[def.fields[0].key] ||= now.HETU_SQL_SERVER ?? "";
  if (def.tokenOf && !ownHetu(def, values) && !tokenReady(def)) return null;
  return def.fields.every((f) => f.optional || values[f.key]) ? values : null;
}

const note = (actor: Actor, def: ConnectionDef, action: "UPDATE" | "DELETE", what: string) =>
  systemDb("connections: change log", actor.id).auditLog.create({
    data: { companyId: actor.companyId, entityType: "Connection", entityId: def.key, action, label: def.name, reason: what, userId: actor.id, byName: actor.fullName },
  });

export const connectionsService = {
  async list(actor: Actor): Promise<ConnectionCard[]> {
    await requireOwner(actor);
    const rows = new Map((await connectionRows()).map((r) => [r.key, r]));
    return CONNECTIONS.map((def) => {
      const row = rows.get(def.key);
      const saved = row ? open<Values>(row.sealed) : null;
      const values = row ? saved : inUse(def);
      return {
        key: def.key,
        state: row ? (saved ? "saved" : "locked") : values ? "server" : "off",
        shown: Object.fromEntries(def.fields.flatMap((f) => (!f.secret && values?.[f.key] ? [[f.key, values[f.key]]] : []))),
        changedBy: row?.changedBy ?? null,
        changedAt: row?.changedAt.toISOString() ?? null,
        test: row?.testedAt ? { ok: !!row.testOk, note: (row.testNote ?? "").replace("ADMS", "the database"), at: row.testedAt.toISOString() } : null,
        ...(def.tokenOf && values ? { tokenFrom: ownHetu(def, values) ? ("own" as const) : ("drivesense" as const) } : {}),
      };
    });
  },

  /** The last changes, without any value. */
  async history(actor: Actor) {
    await requireOwner(actor);
    const rows = await systemDb("connections: change log").auditLog.findMany({
      where: { entityType: "Connection" },
      orderBy: { createdAt: "desc" },
      take: 10,
      select: { id: true, entityId: true, label: true, reason: true, byName: true, createdAt: true },
    });
    return rows.map((r) => ({ id: r.id, name: connectionDef(r.entityId)?.name ?? r.label ?? "", what: r.reason ?? "", by: r.byName ?? "", at: r.createdAt.toISOString() }));
  },

  /** Tests the typed login first. A login that does not work is saved only with `anyway`. */
  async save(actor: Actor, input: { key: string; values: Values; anyway?: boolean }): Promise<TestResult & { saved: boolean }> {
    await requireOwner(actor);
    const def = defOf(input.key);
    const row = (await connectionRows()).find((r) => r.key === def.key);
    const { values: merged, missing } = mergeValues(def, input.values, row ? open<Values>(row.sealed) : null);
    if (Object.keys(missing).length)
      throw new ValidationError("Please fix the marked fields.", Object.fromEntries(Object.entries(missing).map(([k, m]) => [k, [m]])));
    const values = tidy(def, merged);
    const result = await test(def, values);
    if (!result.ok && !input.anyway) return { ...result, saved: false };
    const now = new Date();
    const data = { sealed: seal(values), changedBy: actor.fullName, changedAt: now, testedAt: now, testOk: result.ok, testNote: result.note };
    await systemDb("connections: save", actor.id).connection.upsert({ where: { key: def.key }, create: { key: def.key, ...data }, update: data });
    await note(actor, def, "UPDATE", row ? "Login changed" : "Login added");
    await refreshSavedSettings();
    return { ...result, saved: true };
  },

  /** Tests the login that is in use now. */
  async test(actor: Actor, key: string): Promise<TestResult> {
    await requireOwner(actor);
    const def = defOf(key);
    await refreshSavedSettings();
    const values = inUse(def);
    const result = values ? await test(def, values) : { ok: false, note: "No complete login is saved." };
    await systemDb("connections: test", actor.id).connection.updateMany({
      where: { key },
      data: { testedAt: new Date(), testOk: result.ok, testNote: result.note },
    });
    return result;
  },

  /** Takes the saved login away for good. The server's own setting counts again, if it has one. */
  async remove(actor: Actor, key: string): Promise<void> {
    await requireOwner(actor);
    const def = defOf(key);
    const { count } = await systemDb("connections: remove", actor.id).connection.deleteMany({ where: { key } });
    if (count) await note(actor, def, "DELETE", "Login removed");
    await refreshSavedSettings();
  },
};
