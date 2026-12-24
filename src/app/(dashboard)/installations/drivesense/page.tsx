import type { Metadata } from "next";
import { SourceTabs } from "../source-tabs";
import { Card, CardContent } from "@/components/ui/card";
import type { SP } from "@/components/ds/domain/list-tools";
import { requirePagePermission, requireRole, requireUser } from "@/lib/auth";
import { getCurrentUser as getDsUser } from "@/lib/ds/auth";
import { pageAllowed } from "@/lib/ds/permissions";
import { dsMenu } from "@/lib/ds/shell";
import { InstallationView } from "@/app/(dashboard)/ds/installation/_components/installation-view";

export const metadata: Metadata = { title: "Installations · DriveSense clients" };

/** Operations › Installations, tab "DriveSense clients": DriveSense's Installation module inside FieldServe's page. */
export default async function DriveSenseInstallationsPage({ searchParams }: { searchParams: Promise<SP> }) {
  const params = await searchParams;
  const user = await requireUser();
  requireRole(user, ["ADMIN", "DISPATCHER"]);
  requirePagePermission(user, "/installations");
  const ds = await getDsUser();
  const allowed = ds ? pageAllowed(ds, "installation", (await dsMenu(ds)).hidden) : false;

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Installations</h1>
        <p className="text-muted-foreground text-sm">
          DriveSense clients&apos; new installations, re-installs, replacements and removals, and vehicles waiting for a
          device.
        </p>
      </div>
      <SourceTabs current="ds" />
      {allowed ? (
        <InstallationView searchParams={params} path="/installations/drivesense" embedded />
      ) : (
        <Card>
          <CardContent className="text-muted-foreground py-8 text-center text-sm">
            {ds
              ? "Installation is hidden for you in DriveSense (Admin › Layout or your access)."
              : "You have no DriveSense client yet. Ask a Core9 admin to tick the clients you work on."}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
