import type { Metadata } from "next";
import { LiveMap } from "./live-map-client";
import { dbFor, requirePagePermission, requireRole, requireUser } from "@/lib/auth";
import { getCurrentUser as getDsUser } from "@/lib/ds/auth";
import { fieldService } from "@/modules/field";
import { ScreenWidgets } from "@/components/overview/screen-widgets";

export const metadata: Metadata = { title: "Live map" };

export default async function LiveMapPage() {
  const user = await requireUser();
  requireRole(user, ["ADMIN", "DISPATCHER"]);
  requirePagePermission(user, "/live-map");
  const [technicians, ds] = await Promise.all([fieldService.live(dbFor(user), user), getDsUser().catch(() => null)]);

  return (
    <div className="mx-auto max-w-[1400px] space-y-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Live map</h1>
        <p className="text-muted-foreground text-sm">
          Where your technicians are right now. Positions come from their phone while the app is open; faded pins are
          older than 15 minutes. Choose a technician to see the vehicles of the open client around them that need a redo or a service. Where each job started and ended is under Job locations.
        </p>
      </div>

      <ScreenWidgets />
      {/* Another client or fleet at the top starts the list of nearby vehicles anew. */}
      <LiveMap key={[ds?.client.id, ...(ds?.viewFleets ?? [])].join("|")} technicians={technicians} />
    </div>
  );
}
