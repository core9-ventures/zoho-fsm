import "server-only";
import { clientHetu } from "@/modules/ds/integrations/hetu-clients";
import type { Account } from "@/modules/ds/importer/fleet-export";
import { hetuNow } from "@/modules/nd/nd.drivesense";

export type Client = { id: string; legacyId: string | null };

/** The account that holds the vehicles of each client. */
const ACCOUNT: Record<string, Account> = { ul: "ul", al: "ul", haq: "ul", kkc: "ul", mg: "mg", ne: "ne" };

/**
 * The Hetu that knows the vehicles of this client, or null when it is not connected. Hetu refuses a vehicle to every
 * other client's token, and nobody else's is tried: the same plate can stand at two clients.
 */
export function hetuOf(client: Client) {
  const account = ACCOUNT[client.legacyId ?? client.id];
  if (account) return clientHetu(account);
  return (client.legacyId ?? client.id) === "nd" ? hetuNow() : null;
}

/** Is any Hetu connected that gives live video? */
export const anyHetu = () => !!hetuNow() || (["ul", "mg", "ne"] as const).some((a) => clientHetu(a));
