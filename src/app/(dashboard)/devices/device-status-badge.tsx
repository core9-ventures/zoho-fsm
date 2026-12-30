import { Badge } from "@/components/ui/badge";
import { explain } from "@/lib/explain";
import { DEVICE_STATUS_LABEL, type DeviceStatus } from "@/modules/devices/devices.schema";

/** In stock / Installed / Faulty, with the vehicle it is on. */
export function DeviceStatusBadge({ status, vehicleNo }: { status: DeviceStatus; vehicleNo: string }) {
  return (
    <div>
      <Badge variant={status === "FREE" ? "secondary" : status === "FAULTY" ? "destructive" : "outline"} {...explain("stock", status)}>
        {DEVICE_STATUS_LABEL[status]}
      </Badge>
      {vehicleNo && <p className="text-muted-foreground mt-1 text-xs">on {vehicleNo}</p>}
    </div>
  );
}
