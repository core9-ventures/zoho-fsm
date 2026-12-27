/**
 * Read-only connection to Hetu's SQL Server database (DriveSense-Unilever), where field staff record installations.
 * The login is a read-only one and this module only ever runs SELECT statements: the portal never writes to Hetu.
 * Settings come from the server's .env (HETU_SQL_*); with HETU_SQL_SERVER empty the link is off.
 */
import sql from "mssql";

type Env = Record<string, string | undefined>;

export type HetuSettings = { server: string; port: number; user: string; password: string; database: string };

/** "10.0.0.5,14330" (SQL Server style) or a host plus HETU_SQL_PORT. */
export function hetuSettings(e: Env = process.env): HetuSettings | null {
  const raw = (e.HETU_SQL_SERVER ?? "").trim();
  if (!raw || !e.HETU_SQL_USER || !e.HETU_SQL_PASSWORD || !e.HETU_SQL_DATABASE) return null;
  const [host, p] = raw.split(",").map((s) => s.trim());
  return {
    server: host,
    port: Number(p || e.HETU_SQL_PORT) || 1433,
    user: e.HETU_SQL_USER,
    password: e.HETU_SQL_PASSWORD,
    database: e.HETU_SQL_DATABASE,
  };
}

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
