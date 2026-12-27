import type { Metadata } from "next";
import { NewInstallationForm } from "./new-installation-form";
import { dbFor, requirePermission, requireRole, requireUser } from "@/lib/auth";
import { deviceOptionsService } from "@/modules/device-options";
import { installationsService } from "@/modules/installations";

export const metadata: Metadata = { title: "Installation" };

/** New car installation form: saves the record and its photos for the signed-in technician. */
export default async function NewInstallationPage() {
  const user = await requireUser();
  requireRole(user, ["TECHNICIAN"]);
  requirePermission(user, "field:create");
  const db = dbFor(user);
  const customers = await installationsService.customerOptions(db);
  const deviceOptions = await deviceOptionsService.names(db, user);
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">New entry</h1>
        <p className="text-muted-foreground text-sm">Installation, uninstallation, tampering or removal: choose the type first.</p>
      </div>
      <NewInstallationForm customers={customers} deviceOptions={deviceOptions} />
    </div>
  );
}
