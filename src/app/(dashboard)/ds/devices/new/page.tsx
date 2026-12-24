import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { DeviceForm } from "../_components/device-form";
import { PageHeader } from "@/components/ds/domain/widgets";
import { requireUser } from "@/lib/ds/auth";
import { ownDevices, ownershipOptions } from "@/lib/ds/clients";
import { canWriteDevices } from "@/lib/ds/permissions";

export const metadata: Metadata = { title: "Register device" };

export default async function NewDevicePage() {
  const user = await requireUser();
  if (!canWriteDevices(user)) redirect("/ds/devices");
  return (
    <div className="space-y-4">
      <PageHeader eyebrow="Hardware module" title="Register device" />
      <DeviceForm
        serial={null}
        canArchive={false}
        ownership={ownershipOptions(user.client)}
        initial={{
          serial: "",
          type: "DriveSense Device",
          stage: "Available",
          ownership: ownDevices(user.client),
          location: "Core9 store",
        }}
      />
    </div>
  );
}
