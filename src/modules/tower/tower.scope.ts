import "server-only";
import { towerService, type TowerFilter } from "./tower.service";
import type { CurrentUser } from "@/lib/auth";
import type { AppDb } from "@/lib/db";
import { getCurrentUser as getDsUser, type CurrentUser as DsUser } from "@/lib/ds/auth";
import { NO_FLEET } from "@/lib/ds/client-access";
import { fleetTypeOf } from "@/lib/ds/fleet-types";
import { DS_FSM_ROLES } from "@/lib/ds/roles";
import { hasPermission } from "@/lib/permissions";
import { isOtherCustomer } from "@/modules/ds/fleet/access";

/** The client and fleets picked at the top, with the vehicles the Fleet page shows for them (modules/ds/fleet). */
export function towerScope({ client, viewFleets }: Pick<DsUser, "client" | "viewFleets">): TowerFilter {
  return {
    customerId: client.id,
    keep: (v) =>
      !isOtherCustomer(client.key, v.transporter) &&
      (!viewFleets.length || (v.fleet ? [v.fleet, fleetTypeOf(client, v.fleet)] : [NO_FLEET]).some((f) => viewFleets.includes(f))),
  };
}

type Named = { id: string; name: string; shortName: string | null };
/** What a Monitoring screen shows: always one client. `clients`: for someone without the picker at the top, to choose from. */
export async function towerView(db: AppDb, user: CurrentUser, wanted = ""): Promise<{ filter: TowerFilter; client: Named | null; clients: Named[] }> {
  const picker = DS_FSM_ROLES.includes(user.role) && (!user.customRoleId || hasPermission(user.permissions, "ds:view"));
  const ds = picker ? await getDsUser().catch(() => null) : null;
  if (ds) return { filter: towerScope(ds), client: ds.client, clients: [] };
  const clients = await towerService.customers(db, user);
  const client = clients.find((c) => c.id === wanted) ?? clients[0] ?? null;
  return { filter: { customerId: client?.id }, client, clients };
}
