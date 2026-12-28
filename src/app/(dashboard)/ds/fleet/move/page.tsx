import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { sp, type SP } from "@/components/ds/domain/list-tools";
import { MoveVehicles, RecentMoves } from "@/components/ds/domain/move-vehicles";
import { PageHeader } from "@/components/ds/domain/widgets";
import { requireUser } from "@/lib/ds/auth";
import { clientShortName } from "@/lib/ds/clients";
import { systemDb } from "@/lib/ds/db";
import { fleetTypeOf } from "@/lib/ds/fleet-types";
import { formatIn } from "@/lib/ds/tz";
import { canMove, movesService } from "@/modules/ds/moves";

export const metadata: Metadata = { title: "Move vehicles" };

/** Move single vehicles or a whole fleet to another fleet or another client. */
export default async function MoveVehiclesPage({ searchParams }: { searchParams: Promise<SP> }) {
  const params = await searchParams;
  const user = await requireUser();
  if (!canMove(user)) redirect("/ds/fleet");
  // Several clients are read here for the list of fleets to move to: only the ones this person may open.
  const all = await systemDb("move vehicles: fleets of the clients", user.id).vehicle.findMany({
    where: { companyId: user.client.companyId, customerId: { in: user.clients.map((c) => c.id) }, deletedAt: null },
    select: { id: true, code: true, plate: true, fleet: true, transporter: true, archived: true, customerId: true },
    orderBy: { plate: "asc" },
  });
  const fleets = new Map<string, Set<string>>();
  for (const v of all)
    if (v.fleet && !v.archived) fleets.set(v.customerId, (fleets.get(v.customerId) ?? new Set<string>()).add(v.fleet));
  const recent = await movesService.recent(user);
  return (
    <div className="space-y-4">
      <PageHeader
        eyebrow="Vehicles"
        title="Move vehicles"
        note={`Move single vehicles or a whole fleet of ${clientShortName(user.client)} to another fleet or client. Devices, visits and history go with them.`}
      />
      <MoveVehicles
        key={user.client.id}
        client={{ id: user.client.id, name: clientShortName(user.client) }}
        clients={user.clients.map((c) => ({
          id: c.id,
          key: c.key,
          name: clientShortName(c),
          fleets: [...(fleets.get(c.id) ?? [])].sort(),
        }))}
        vehicles={all
          .filter((v) => v.customerId === user.client.id)
          .map((v) => ({
            id: v.id,
            code: v.code,
            plate: v.plate,
            fleet: v.fleet ?? "",
            type: v.fleet ? fleetTypeOf(user.client, v.fleet) : "",
            transporter: v.transporter ?? "",
            removed: v.archived,
          }))}
        start={{ fleet: sp(params, "fleet"), code: sp(params, "vehicle") }}
      />
      <RecentMoves moves={recent.map((m) => ({ ...m, at: formatIn(m.at, user.client.timeZone) }))} />
    </div>
  );
}
