import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ENTRY_TYPES } from "@/components/ds/domain/entry-types";
import { sp, type SP } from "@/components/ds/domain/list-tools";
import { VisitPicker } from "@/components/ds/domain/visit-picker";
import { requireUser } from "@/lib/ds/auth";
import { canWriteRecords } from "@/lib/ds/permissions";
import { loadFleet } from "@/modules/ds/fleet";
import { ScreenWidgets } from "@/components/overview/screen-widgets";
import { canPlanVisits } from "@/modules/visits";

export const metadata: Metadata = { title: "Log a visit" };

/** Log a visit: pick the vehicle, then what was done. The visit form opens already filled in. */
export default async function VisitPage({ searchParams }: { searchParams: Promise<SP> }) {
  const wanted = sp(await searchParams, "entry");
  const entry = ENTRY_TYPES.find((e) => e.key === wanted)?.key;
  const user = await requireUser();
  if (!canWriteRecords(user)) redirect("/ds/dashboard");
  const fleet = await loadFleet(user);
  const vehicles = fleet.fVehicles
    .map((v) => ({
      id: v.id,
      plate: v.plate,
      sub: [v.transporter, v.region].filter(Boolean).join(" · "),
      servicedQ: !!v.servicedQ,
    }))
    .sort((a, b) => a.plate.localeCompare(b.plate));
  return (
    <div className="mx-auto max-w-xl space-y-4">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">Log a visit</h1>
        <p className="text-muted-foreground text-sm">Pick the vehicle, then what you did.</p>
        {canPlanVisits(user.fsm, user) && (
          <p className="text-sm">
            Not done yet?{" "}
            <Link href="/ds/visit/plan" className="text-primary hover:underline">
              Plan the visit and give it to a technician
            </Link>
          </p>
        )}
      </div>
      <VisitPicker key={entry ?? "all"} vehicles={vehicles} entry={entry} />
      <ScreenWidgets />
    </div>
  );
}
