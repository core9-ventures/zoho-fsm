import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { DeviceForm } from "../../_components/device-form";
import { PageHeader } from "@/components/ds/domain/widgets";
import { dbFor, requireUser } from "@/lib/ds/auth";
import { ownershipOptions } from "@/lib/ds/clients";
import { toDsDevice } from "@/lib/ds/devices-map";
import { canWriteDevices, isPortalAdmin } from "@/lib/ds/permissions";
import { DEVICE_TYPES, type DeviceInput } from "@/modules/ds/devices";

export const metadata: Metadata = { title: "Edit device" };

const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : "");

export default async function EditDevicePage({ params }: { params: Promise<{ serial: string }> }) {
  const serial = decodeURIComponent((await params).serial);
  const user = await requireUser();
  if (!canWriteDevices(user)) redirect(`/ds/devices/${encodeURIComponent(serial)}`);
  const row = await dbFor(user).device.findFirst({ where: { deviceId: serial } });
  if (!row) notFound();
  const d = toDsDevice(row);
  const type = (DEVICE_TYPES as readonly string[]).includes(d.type)
    ? (d.type as DeviceInput["type"])
    : "DriveSense Device";
  return (
    <div className="space-y-4">
      <PageHeader eyebrow="Edit device" title={d.serial} />
      <DeviceForm
        serial={d.serial}
        canArchive={isPortalAdmin(user)}
        // An owner from another client's list ("Unilever-owned" on a POC device) stays a choice.
        ownership={[...new Set([...ownershipOptions(user.client), ...(d.ownership ? [d.ownership as string] : [])])]}
        initial={{
          serial: d.serial,
          type,
          model: d.model ?? "",
          ownership: d.ownership ?? "",
          supplier: d.supplier ?? "",
          stage: d.stage ?? "Available",
          location: d.location ?? "",
          store: d.store ?? "",
          notes: d.notes ?? "",
          imei: d.imei ?? "",
          sim: d.sim ?? "",
          purchaseDate: day(d.purchaseDate),
          warrantyUntil: day(d.warrantyUntil),
        }}
      />
    </div>
  );
}
