import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { PlanVisits } from "./plan-visits";
import { BotPanel } from "@/components/bots/bot-panel";
import { sp, type SP } from "@/components/ds/domain/list-tools";
import { dbFor } from "@/lib/auth";
import { requireUser } from "@/lib/ds/auth";
import { todayIn } from "@/lib/tz";
import { loadFleet } from "@/modules/ds/fleet";
import { canAssignVisits, canPlanVisits, visitsService } from "@/modules/visits";

export const metadata: Metadata = { title: "Plan visits" };

/** Plan visits: the office logs what a vehicle needs, then somebody gives it to a technician. */
export default async function PlanVisitsPage({ searchParams }: { searchParams: Promise<SP> }) {
  const ds = await requireUser();
  const user = ds.fsm;
  if (!canPlanVisits(user, ds)) redirect("/ds/visit");
  const db = dbFor(user);
  const fleet = await loadFleet(ds);
  const [visits, technicians] = await Promise.all([visitsService.list({ db, user, ds }, fleet), visitsService.technicians(db)]);
  const vehicles = fleet.fVehicles
    .map((v) => ({ id: v.id, plate: v.plate, sub: [v.transporter, v.region].filter(Boolean).join(", ") }))
    .sort((a, b) => a.plate.localeCompare(b.plate));
  const wanted = sp(await searchParams, "vehicle");
  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <PlanVisits
        key={wanted}
        client={ds.client.name}
        today={todayIn(ds.client.timeZone)}
        visits={visits}
        vehicles={vehicles}
        technicians={technicians}
        canAssign={canAssignVisits(user, ds)}
        start={vehicles.find((v) => v.id === wanted)}
      >
        <BotPanel bot="visits" />
      </PlanVisits>
    </div>
  );
}
