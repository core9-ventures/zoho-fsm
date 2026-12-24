import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { VehicleForm } from "@/components/ds/domain/vehicle-form";
import { PageHeader } from "@/components/ds/domain/widgets";
import { requireUser } from "@/lib/ds/auth";
import { fleetTypes } from "@/lib/ds/clients";
import { canWriteRecords } from "@/lib/ds/permissions";
import { loadFleet } from "@/modules/ds/fleet";

export const metadata: Metadata = { title: "Add vehicle" };

export default async function NewVehiclePage() {
  const user = await requireUser();
  if (!canWriteRecords(user)) redirect("/ds/fleet");
  const fleet = await loadFleet(user);
  const transporters = [...new Set(fleet.vehicles.map((v) => v.transporter).filter((t): t is string => !!t))].sort();
  return (
    <div className="space-y-4">
      <PageHeader eyebrow="Fleet module" title="Add vehicle" />
      <VehicleForm
        code={null}
        initial={{ plate: "" }}
        transporters={transporters}
        fleetTypes={fleetTypes(user.client)}
        canArchive={false}
        archived={false}
      />
    </div>
  );
}
