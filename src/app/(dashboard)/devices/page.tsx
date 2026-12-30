import type { Metadata } from "next";
import { DeleteDeviceButton } from "./delete-device-button";
import { DeviceImport } from "./device-import";
import { DeviceOptionsManager } from "./device-options-manager";
import { DeviceStatusBadge } from "./device-status-badge";
import { DeviceStatusButton } from "./device-status-button";
import { Pagination } from "@/components/data-table/pagination";
import { SearchInput } from "@/components/data-table/search-input";
import { UrlSelect } from "@/components/data-table/url-select";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { dbFor, requirePagePermission, requireRole, requireUser } from "@/lib/auth";
import { soFar } from "@/lib/pagination";
import { deviceOptionsService } from "@/modules/device-options";
import { deviceListQuerySchema, devicesService } from "@/modules/devices";
import { DateRangeFilter } from "@/components/data-table/date-range-filter";
import { ScreenWidgets } from "@/components/overview/screen-widgets";

export const metadata: Metadata = { title: "Device stock" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function DevicesPage({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const user = await requireUser();
  requireRole(user, ["ADMIN", "DISPATCHER"]);
  requirePagePermission(user, "/devices");
  const db = dbFor(user);
  const q = soFar(deviceListQuerySchema.parse(sp));
  const [result, counts, options] = await Promise.all([
    devicesService.list(db, q),
    devicesService.counts(db),
    deviceOptionsService.listAll(db, user),
  ]);

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Device stock</h1>
          <p className="text-muted-foreground text-sm">
            Devices waiting to be installed. When a technician types a Device ID on a new installation, the SIM, device
            model and IMEI are filled in from here.
          </p>
        </div>
        <DeviceOptionsManager options={options} />
      </div>

      <ScreenWidgets />

      <DeviceImport />

      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="secondary">{counts.free} in stock</Badge>
        <Badge variant="outline">{counts.used} installed</Badge>
        {counts.faulty > 0 && <Badge variant="destructive">{counts.faulty} faulty</Badge>}
      </div>

      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        <SearchInput placeholder="Search Device ID, SIM, IMEI or type" />
        <DateRangeFilter label="Added" />
        <UrlSelect
          param="status"
          label="Status"
          allLabel="Any status"
          options={[
            { value: "FREE", label: "In stock" },
            { value: "USED", label: "Installed" },
            { value: "FAULTY", label: "Faulty" },
          ]}
        />
      </div>

      <Card className="py-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Device ID</TableHead>
              <TableHead>SIM No</TableHead>
              <TableHead className="hidden md:table-cell">Device model</TableHead>
              <TableHead>IMEI</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="hidden lg:table-cell">Customer</TableHead>
              <TableHead className="w-px" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {result.items.length === 0 && (
              <TableRow>
                <TableCell colSpan={7} className="text-muted-foreground py-10 text-center">
                  No devices in stock yet. Upload an Excel file above.
                </TableCell>
              </TableRow>
            )}
            {result.items.map((d) => (
              <TableRow key={d.id}>
                <TableCell className="font-mono text-sm font-medium">{d.deviceId}</TableCell>
                <TableCell className="font-mono text-sm">{d.simNo}</TableCell>
                <TableCell className="hidden text-sm md:table-cell">{d.deviceType}</TableCell>
                <TableCell className="font-mono text-sm">{d.imei}</TableCell>
                <TableCell>
                  <DeviceStatusBadge status={d.status} vehicleNo={d.vehicleNo} />
                </TableCell>
                <TableCell className="text-muted-foreground hidden text-sm lg:table-cell">{d.customerName || "—"}</TableCell>
                <TableCell className="whitespace-nowrap">
                  <DeviceStatusButton id={d.id} deviceId={d.deviceId} status={d.status} />
                  {user.role === "ADMIN" && <DeleteDeviceButton id={d.id} deviceId={d.deviceId} />}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Card>

      <Pagination
        page={q.page}
        pageSize={q.pageSize}
        totalCount={result.totalCount}
        basePath="/devices"
        searchParams={sp}
      />
    </div>
  );
}
