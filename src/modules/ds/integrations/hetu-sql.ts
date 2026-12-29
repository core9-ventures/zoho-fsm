/**
 * Read-only connection to the ADMS (DriveSense, Hetu) SQL Server databases, where field staff record installations:
 * Unilever's (HETU_SQL_*), Magnum's (HETU_SQL_MAGNUM_*) and Nestlé Dedicated's (HETU_SQL_NESTLE_*).
 * The login is a read-only one and this module only ever runs SELECT statements: the portal never writes to Hetu.
 * The logins come from Settings, Connections, or the server's .env; an account without its login is off. HETU_SQL_SERVER is used for all of them,
 * unless an account names its own.
 */
import sql from "mssql";
import { withSaved } from "@/lib/saved-settings";
import type { Account } from "@/modules/ds/importer/fleet-export";

type Env = Record<string, string | undefined>;

export type HetuSettings = { server: string; port: number; user: string; password: string; database: string };

/** "10.0.0.5,14330" (SQL Server style) or a host plus HETU_SQL_PORT. */
export function hetuSettings(e: Env = withSaved(process.env), prefix = "HETU_SQL"): HetuSettings | null {
  const raw = (e[`${prefix}_SERVER`] || e.HETU_SQL_SERVER || "").trim();
  const user = e[`${prefix}_USER`];
  const password = e[`${prefix}_PASSWORD`];
  const database = e[`${prefix}_DATABASE`];
  if (!raw || !user || !password || !database) return null;
  const [host, p] = raw.split(",").map((s) => s.trim());
  return {
    server: host,
    port: Number(p || e.HETU_SQL_PORT) || 1433,
    user,
    password,
    database,
  };
}

const ACCOUNTS: { key: Account; name: string; prefix: string }[] = [
  { key: "ul", name: "Unilever, Allied, KKC and Haq", prefix: "HETU_SQL" },
  { key: "mg", name: "Magnum", prefix: "HETU_SQL_MAGNUM" },
  { key: "ne", name: "Nestlé Dedicated", prefix: "HETU_SQL_NESTLE" },
];
/** The accounts that are set up on this server. */
export const hetuAccounts = (e: Env = withSaved(process.env)) =>
  ACCOUNTS.flatMap(({ key, name, prefix }) => {
    const settings = hetuSettings(e, prefix);
    return settings ? [{ key, name, settings }] : [];
  });
/** Every account and whether it is set up, for the settings page (no secrets). */
export const hetuAccountStatus = (e: Env = withSaved(process.env)) =>
  ACCOUNTS.map(({ name, prefix }) => ({ name, on: !!hetuSettings(e, prefix) }));

export const hetuEveryMinutes = (e: Env = process.env) => Math.max(5, Number(e.HETU_SYNC_MINUTES) || 15);

/** Only reads are allowed through this module. */
const READ_ONLY = /^\s*(select|with)\b/i;
const WRITES = /\b(insert|update|delete|merge|drop|alter|create|truncate|exec|execute|grant|revoke|into)\b/i;
export function assertReadOnly(query: string) {
  if (!READ_ONLY.test(query) || WRITES.test(query)) throw new Error("Hetu link: only SELECT queries are allowed.");
}

/** Opens a connection, runs one read, closes it. */
export async function hetuRead<T = Record<string, unknown>>(
  s: HetuSettings,
  query: string,
  params: Record<string, unknown> = {},
): Promise<T[]> {
  assertReadOnly(query);
  const pool = await new sql.ConnectionPool({
    server: s.server,
    port: s.port,
    user: s.user,
    password: s.password,
    database: s.database,
    options: { encrypt: true, trustServerCertificate: true, readOnlyIntent: true },
    connectionTimeout: 20_000,
    requestTimeout: 60_000,
  }).connect();
  try {
    const req = pool.request();
    for (const [k, v] of Object.entries(params)) req.input(k, v);
    return (await req.query<T>(query)).recordset;
  } finally {
    await pool.close();
  }
}
