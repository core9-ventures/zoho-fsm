import "server-only";
import { systemDb } from "@/lib/ds/db";
import { movedFrom } from "@/modules/ds/moves/moves.rules";
import { plateId } from "@/modules/ds/vehicles/vehicles.rules";

type Client = { id: string; key: string; companyId: string };

/**
 * The vehicles that were moved out of this client, by vehicle id and by plate, with the client each one is at now.
 * Job Tracker and Zoho know nothing of a move, so their syncs use this: what they send about such a vehicle goes to its
 * new client, and what went along with the move is not added here again.
 */
export async function movedOutOf(client: Client) {
  const rows = (
    await systemDb("vehicles moved to another client").vehicle.findMany({
      where: { companyId: client.companyId, customerId: { not: client.id } },
      select: { code: true, plate: true, device: true, inRegister: true, extra: true, customerId: true },
    })
  ).filter((v) => movedFrom(v.extra).includes(client.key));
  const homes = new Map(
    (rows.length
      ? await systemDb("clients of moved vehicles").customer.findMany({
          where: { id: { in: [...new Set(rows.map((v) => v.customerId))] }, legacyId: { not: null } },
          select: { id: true, legacyId: true, companyId: true },
        })
      : []
    ).map((c) => [c.id, { id: c.id, key: c.legacyId as string, companyId: c.companyId } satisfies Client]),
  );
  const vehicles = rows.filter((v) => homes.has(v.customerId));
  const now = new Map<string, Client>();
  for (const v of vehicles) for (const id of [v.code, plateId(v.plate)]) now.set(id, homes.get(v.customerId)!);
  return { vehicles, clients: [...homes.values()], ids: [...now.keys()], homeOf: (vid: string | null | undefined): Client => now.get(vid ?? "") ?? client };
}
