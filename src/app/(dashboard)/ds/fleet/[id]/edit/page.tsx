import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { VehicleForm } from "@/components/ds/domain/vehicle-form";
import { PageHeader } from "@/components/ds/domain/widgets";
import { dbFor, requireUser } from "@/lib/ds/auth";
import { fleetTypes } from "@/lib/ds/clients";
import { canWriteRecords, isPortalAdmin } from "@/lib/ds/permissions";
import { loadFleet } from "@/modules/ds/fleet";
import { canMove } from "@/modules/ds/moves";

export const metadata: Metadata = { title: "Edit vehicle" };

export default async function EditVehiclePage({ params }: { params: Promise<{ id: string }> }) {
  const code = decodeURIComponent((await params).id);
  const user = await requireUser();
  if (!canWriteRecords(user)) redirect(`/ds/fleet/${encodeURIComponent(code)}`);
  const fleet = await loadFleet(user);
  const v = await dbFor(user).vehicle.findFirst({ where: { code } });
  if (!v || (fleet.scope.length && !fleet.scope.includes(v.transporter || "(none)"))) notFound();
  const transporters = [...new Set(fleet.vehicles.map((x) => x.transporter).filter((t): t is string => !!t))].sort();
  return (
    <div className="space-y-4">
      <PageHeader eyebrow="Edit vehicle" title={v.plate} />
      <VehicleForm
        code={v.code}
        archived={v.archived}
        canArchive={isPortalAdmin(user)}
        canDelete={user.role === "SUPER_ADMIN"}
        fleetLocked={!!v.fleet && !canMove(user)}
        transporters={transporters}
        fleetTypes={fleetTypes(user.client)}
        initial={{
          plate: v.plate,
          fleet: v.fleet ?? "",
          transporter: v.transporter ?? "",
          region: v.region ?? "",
          city: v.city ?? "",
          vehicleType: v.vehicleType ?? "",
          make: v.make ?? "",
          model: v.model ?? "",
          year: v.year ?? "",
          remarks: v.remarks ?? "",
        }}
      />
    </div>
  );
}
