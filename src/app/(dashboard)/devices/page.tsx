import type { Metadata } from "next";
import { DeleteDeviceButton } from "./delete-device-button";
import { DeviceImport } from "./device-import";
import { Pagination } from "@/components/data-table/pagination";
import { SearchInput } from "@/components/data-table/search-input";
import { UrlSelect } from "@/components/data-table/url-select";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { dbFor, requirePagePermission, requireRole, requireUser } from "@/lib/auth";
import { deviceListQuerySchema, devicesService } from "@/modules/devices";

export const metadata: Metadata = { title: "Device stock" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function DevicesPage({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const user = await requireUser();
  requireRole(user, ["ADMIN", "DISPATCHER"]);
  requirePagePermission(user, "/devices");
  const db = dbFor(user);
  const q = deviceListQuerySchema.parse(sp);
  const [result, counts] = await Promise.all([devicesService.list(db, q), devicesService.counts(db)]);

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Device stock</h1>
        <p className="text-muted-foreground text-sm">
          Devices waiting to be installed. When a technician types a Device ID on a new installation, the SIM, device
          type and IMEI are filled in from here.
        </p>
      </div>

      <DeviceImport />

      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="secondary">{counts.free} free</Badge>
        <Badge variant="outline">{counts.used} installed</Badge>
      </div>

      <div className="flex flex-col gap-2 sm:flex-row">
        <SearchInput placeholder="Search Device ID, SIM, IMEI or type" />
        <UrlSelect
          param="status"
          label="Status"
          allLabel="Any status"
          options={[
            { value: "FREE", label: "Free" },
            { value: "USED", label: "Installed" },
          ]}
        />
      </div>

      <Card className="py-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Device ID</TableHead>
              <TableHead>SIM No</TableHead>
              <TableHead className="hidden md:table-cell">Device type</TableHead>
              <TableHead>IMEI</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="w-px" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {result.items.length === 0 && (
              <TableRow>
                <TableCell colSpan={6} className="text-muted-foreground py-10 text-center">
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
                  {d.status === "USED" ? (
                    <div>
                      <Badge variant="outline">Installed</Badge>
                      {d.vehicleNo && <p className="text-muted-foreground mt-1 text-xs">on {d.vehicleNo}</p>}
                    </div>
                  ) : (
                    <Badge variant="secondary">Free</Badge>
                  )}
                </TableCell>
                <TableCell>
                  <DeleteDeviceButton id={d.id} deviceId={d.deviceId} />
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
