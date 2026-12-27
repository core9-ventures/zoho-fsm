import type { Metadata } from "next";
import { NdSettingsForm } from "./nd-settings-form";
import { dbFor, requirePagePermission, requireRole, requireUser } from "@/lib/auth";
import { ndService, ndSourceIsLive } from "@/modules/nd";

export const metadata: Metadata = { title: "Inspection rules" };

export default async function NdSettingsPage() {
  const user = await requireUser();
  requireRole(user, ["ADMIN"]);
  requirePagePermission(user, "/nd/settings");
  const config = await ndService.testConfig(dbFor(user));
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Inspection rules</h1>
        <p className="text-muted-foreground text-sm">
          Which checks the ND Bot runs on a vehicle, in what order, their limits, and the fix it tells the technician when one fails.
          Changes apply to the next test.
        </p>
      </div>
      <NdSettingsForm initial={config} live={ndSourceIsLive()} />
    </div>
  );
}
