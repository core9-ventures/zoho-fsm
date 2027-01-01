import "server-only";
import { withSaved } from "@/lib/saved-settings";
import type { Account } from "@/modules/ds/importer/fleet-export";
import { createHetuClient, type HetuClient, type HetuSettings } from "@/modules/nd/nd.hetu";
import type { SeenDevice } from "./hetu-compare";
import { hetuAccounts, hetuRead } from "./hetu-sql";

/**
 * The Hetu API of Unilever, Magnum and Nestlé Dedicated (Nestlé Non Dedicated has its own in modules/nd). Hetu gives each
 * client's vehicles only to that client's token. DriveSense keeps that token fresh in the client's own database, so it is
 * read there with the read-only login. An own App ID and secret are used instead when both are filled in.
 */
type Env = Record<string, string | undefined>;

const PREFIX: Record<Account, string> = { ul: "HETU_UL", mg: "HETU_MG", ne: "HETU_NE" };
const TOKEN_SQL = "SELECT TOP 1 Token FROM dbo.ApiTokens ORDER BY Id DESC";

/** The newest Hetu token in this client's DriveSense database, or "". */
export async function clientHetuToken(key: Account): Promise<string> {
  const account = hetuAccounts().find((a) => a.key === key);
  if (!account) return "";
  const [row] = await hetuRead<{ Token: string | null }>(account.settings, TOKEN_SQL);
  return row?.Token?.trim() ?? "";
}

/** Null while the address is missing, or there is nowhere to take a token from. */
export function clientHetuSettings(key: Account, e: Env = withSaved(process.env)): HetuSettings | null {
  const url = e[`${PREFIX[key]}_API_URL`];
  const appCid = e[`${PREFIX[key]}_APP_CID`];
  const appSecret = e[`${PREFIX[key]}_APP_SECRET`];
  if (!url) return null;
  if (appCid && appSecret) return { url, token: { kind: "login", loginPath: "sys/login", appCid, appSecret } };
  return hetuAccounts(e).some((a) => a.key === key) ? { url, token: { kind: "borrow", load: () => clientHetuToken(key) } } : null;
}

/** The device lists of these Hetu accounts (saved at Hetu: no SIM data is used). One that does not answer is named in `failed`. */
export async function readHetuDevices(accounts: { key: string; hetu: () => HetuClient | null }[]) {
  const read: Record<string, number> = {};
  const failed: string[] = [];
  const seen: SeenDevice[] = [];
  await Promise.all(
    accounts.map(async ({ key, hetu }) => {
      try {
        const list = await hetu()?.devices();
        if (!list) throw new Error("not connected");
        if (!list.length) throw new Error("returned no devices");
        read[key] = list.length;
        for (const d of list) seen.push({ ...d, account: key });
      } catch (err) {
        failed.push(`${key}: ${err instanceof Error ? err.message : err}`);
      }
    }),
  );
  return { read, failed, seen };
}

export const CLIENT_HETU = (["ul", "mg", "ne"] as const).map((key) => ({ key, hetu: () => clientHetu(key) }));

const kept = new Map<Account, { key: string; client: HetuClient }>();

/** This client's Hetu, or null when it is not set up. Kept, so that its token is used again; a new one when a login changes. */
export function clientHetu(key: Account): HetuClient | null {
  const settings = clientHetuSettings(key);
  if (!settings) return null;
  // A changed database login can mean another token.
  const id = JSON.stringify([settings, hetuAccounts().find((a) => a.key === key)?.settings]);
  const had = kept.get(key);
  if (had?.key === id) return had.client;
  const client = createHetuClient(settings);
  kept.set(key, { key: id, client });
  return client;
}
