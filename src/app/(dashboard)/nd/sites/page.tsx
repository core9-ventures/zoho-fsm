import type { Metadata } from "next";
import { SitesForm } from "./sites-form";
import { dbFor, requirePagePermission, requireRole, requireUser } from "@/lib/auth";
import { DriveSenseError, ndService, ndSourceIsLive } from "@/modules/nd";
import { ScreenWidgets } from "@/components/overview/screen-widgets";

export const metadata: Metadata = { title: "Tracked plants · ND" };
export const dynamic = "force-dynamic";

export default async function NdSitesPage() {
  const user = await requireUser();
  requireRole(user, ["ADMIN"]);
  requirePagePermission(user, "/nd/sites");
  const data = await ndService.siteChoices(dbFor(user)).catch((err: unknown) => {
    if (err instanceof DriveSenseError) return null;
    throw err;
  });
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Tracked plants</h1>
        <p className="text-muted-foreground text-sm">
          ND shows trips, warnings, tests and chat of these plants only. Other plants are hidden, not deleted. Permanent devices are
          checked at every plant.{!ndSourceIsLive() && " Sample plants: DriveSense is not connected here."}
        </p>
      </div>

      <ScreenWidgets />
      {data ? (
        <SitesForm key={data.tracked.join()} sites={data.sites} tracked={data.tracked} />
      ) : (
        <p role="alert" className="border-destructive/40 bg-destructive/10 text-destructive rounded-lg border px-3 py-2 text-sm">
          DriveSense did not answer, so the plants cannot be shown. Try again in a minute.
        </p>
      )}
    </div>
  );
}
