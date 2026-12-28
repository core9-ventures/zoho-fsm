import type { Metadata } from "next";
import Link from "next/link";
import { NewAssetButton } from "./assets-client";
import { DeviceStatusBadge } from "../devices/device-status-badge";
import { Pagination } from "@/components/data-table/pagination";
import { SearchInput } from "@/components/data-table/search-input";
import { UrlSelect } from "@/components/data-table/url-select";
import { AssetStatusBadge, WarrantyBadge } from "@/components/domain/badges";
import { ExcelImport, ExportButton } from "@/components/domain/excel-import";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { dbFor, requirePagePermission, requireRole, requireUser } from "@/lib/auth";
import { soFar } from "@/lib/pagination";
import { formatDay } from "@/lib/format";
import { formatIn } from "@/lib/tz";
import {
  ASSET_STATUS_LABEL,
  ASSET_STATUSES,
  assetListQuerySchema,
  assetsService,
  WARRANTY_LABEL,
  WARRANTY_STATES,
} from "@/modules/assets";
import { companiesService } from "@/modules/companies";
import type { AssetDto } from "@/modules/assets/assets.schema";
import { customersService } from "@/modules/customers";
import { DEVICE_STATUS_LABEL, DEVICE_STATUSES, deviceListQuerySchema, devicesService } from "@/modules/devices";
import { DateRangeFilter } from "@/components/data-table/date-range-filter";
import { ScreenWidgets } from "@/components/overview/screen-widgets";

export const metadata: Metadata = { title: "Assets" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function AssetsPage({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const user = await requireUser();
  requireRole(user, ["ADMIN", "DISPATCHER"]);
  requirePagePermission(user, "/assets");
  const db = dbFor(user);
  const view = sp.view === "devices" ? "devices" : "vehicles";
  if (view === "devices") return <DevicesView sp={sp} db={db} />;
  const q = soFar(assetListQuerySchema.parse(sp));
  const { timeZone } = await companiesService.getSettings(db, user);
  const [result, customers] = await Promise.all([assetsService.list(db, q, timeZone), customersService.options(db)]);

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Assets</h1>
          <p className="text-muted-foreground text-sm">
            Customer vehicles with the devices fitted on them, warranty cover and service history.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <ExcelImport
            importUrl="/api/v1/assets/import"
            sampleUrl="/api/v1/assets/sample"
            noun="assets"
            columns="Customer Name, Site, Vehicle No, Category, Brand, Model, Serial Number, Install Date, Warranty Ends, Status"
          />
          <ExportButton exportUrl="/api/v1/assets/export" />
          <NewAssetButton customers={customers} />
        </div>
      </div>

      <ScreenWidgets />

      <ViewTabs view="vehicles" />

      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        <SearchInput placeholder="Search vehicle no, device ID, SIM, IMEI, customer" />
        <DateRangeFilter label="Added" />
        <UrlSelect
          param="status"
          label="Status"
          allLabel="Any status"
          options={ASSET_STATUSES.map((s) => ({ value: s, label: ASSET_STATUS_LABEL[s] }))}
        />
        <UrlSelect
          param="warranty"
          label="Warranty"
          allLabel="Any warranty"
          options={WARRANTY_STATES.map((s) => ({ value: s, label: WARRANTY_LABEL[s] }))}
        />
        <UrlSelect
          param="sortBy"
          label="Sort"
          allLabel="Sort: name"
          options={[
            { value: "warrantyEndDate", label: "Sort: warranty end" },
            { value: "createdAt", label: "Sort: oldest first" },
          ]}
        />
      </div>

      <Card className="py-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Vehicle no</TableHead>
              <TableHead>Customer</TableHead>
              <TableHead>Device ID</TableHead>
              <TableHead className="hidden md:table-cell">Device model</TableHead>
              <TableHead className="hidden lg:table-cell">SIM no</TableHead>
              <TableHead className="hidden xl:table-cell">IMEI</TableHead>
              <TableHead className="hidden md:table-cell">Warranty</TableHead>
              <TableHead className="hidden xl:table-cell">Last service</TableHead>
              <TableHead>Status</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {result.items.length === 0 && (
              <TableRow>
                <TableCell colSpan={10} className="text-muted-foreground py-10 text-center">
                  No assets match these filters.
                </TableCell>
              </TableRow>
            )}
            {result.items.map((a) => (
              <TableRow key={a.id}>
                <TableCell>
                  <Link href={`/assets/${a.id}`} className="font-medium hover:underline">
                    {a.name}
                  </Link>
                  <p className="text-muted-foreground text-xs">
                    {[a.category, a.brand, a.model].filter(Boolean).join(" · ") || "—"}
                  </p>
                </TableCell>
                <TableCell>
                  <Link href={`/customers/${a.customerId}`} className="text-sm hover:underline">
                    {a.customerName}
                  </Link>
                  {a.siteLabel && <p className="text-muted-foreground max-w-56 truncate text-xs">{a.siteLabel}</p>}
                </TableCell>
                <TableCell className="font-mono text-xs">
                  <DeviceLines a={a} pick={(d) => d.deviceId} />
                </TableCell>
                <TableCell className="hidden text-xs md:table-cell">
                  <DeviceLines a={a} pick={(d) => d.deviceType} />
                </TableCell>
                <TableCell className="hidden font-mono text-xs lg:table-cell">
                  <DeviceLines a={a} pick={(d) => d.simNo} />
                </TableCell>
                <TableCell className="hidden font-mono text-xs xl:table-cell">
                  <DeviceLines a={a} pick={(d) => d.imei} fallback={a.imei} />
                </TableCell>
                <TableCell className="hidden md:table-cell">
                  <WarrantyBadge state={a.warranty} />
                  {a.warrantyEndDate && (
                    <p className="text-muted-foreground mt-1 text-xs">{formatDay(a.warrantyEndDate)}</p>
                  )}
                </TableCell>
                <TableCell className="text-muted-foreground hidden text-sm xl:table-cell">
                  {a.lastServiceAt ? formatIn(new Date(a.lastServiceAt), timeZone, "dd MMM yyyy") : "—"}
                </TableCell>
                <TableCell>
                  <AssetStatusBadge status={a.status} />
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
        basePath="/assets"
        searchParams={sp}
      />
    </div>
  );
}

/** Vehicles (with their devices) or Devices (every device, in stock or installed). */
function ViewTabs({ view }: { view: "vehicles" | "devices" }) {
  const tab = (key: "vehicles" | "devices", label: string, href: string) => (
    <Link
      href={href}
      aria-current={view === key ? "page" : undefined}
      className={`rounded-md px-3 py-1.5 text-sm font-medium ${
        view === key ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted"
      }`}
    >
      {label}
    </Link>
  );
  return (
    <div className="flex gap-1">
      {tab("vehicles", "Vehicles", "/assets")}
      {tab("devices", "Devices", "/assets?view=devices")}
    </div>
  );
}

/** Every device of the company: Device ID, type, SIM, IMEI, status, the vehicle it is on and its customer. */
async function DevicesView({ sp, db }: { sp: Record<string, string | string[] | undefined>; db: ReturnType<typeof dbFor> }) {
  const q = soFar(deviceListQuerySchema.catch({ page: 1, pageSize: 20 }).parse(sp));
  const [result, counts] = await Promise.all([devicesService.list(db, q), devicesService.counts(db)]);
  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Assets</h1>
          <p className="text-muted-foreground text-sm">
            Every device: in stock, or installed on a vehicle. Upload new devices on the Device stock page.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <ExportButton exportUrl="/api/v1/devices/export" />
          <Link href="/devices" className="text-sm font-medium underline-offset-4 hover:underline">
            Device stock
          </Link>
        </div>
      </div>

      <ViewTabs view="devices" />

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
          options={DEVICE_STATUSES.map((s) => ({ value: s, label: DEVICE_STATUS_LABEL[s] }))}
        />
      </div>

      <Card className="py-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Device ID</TableHead>
              <TableHead className="hidden md:table-cell">Type</TableHead>
              <TableHead className="hidden lg:table-cell">SIM No</TableHead>
              <TableHead className="hidden lg:table-cell">IMEI</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Vehicle</TableHead>
              <TableHead className="hidden md:table-cell">Customer</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {result.items.length === 0 && (
              <TableRow>
                <TableCell colSpan={7} className="text-muted-foreground py-10 text-center">
                  No devices match these filters.
                </TableCell>
              </TableRow>
            )}
            {result.items.map((d) => (
              <TableRow key={d.id}>
                <TableCell className="font-mono text-sm font-medium">{d.deviceId}</TableCell>
                <TableCell className="hidden text-sm md:table-cell">{d.deviceType}</TableCell>
                <TableCell className="hidden font-mono text-xs lg:table-cell">{d.simNo}</TableCell>
                <TableCell className="hidden font-mono text-xs lg:table-cell">{d.imei}</TableCell>
                <TableCell>
                  <DeviceStatusBadge status={d.status} vehicleNo="" />
                </TableCell>
                <TableCell className="text-sm">
                  {d.vehicleNo ? (
                    d.assetId ? (
                      <Link href={`/assets/${d.assetId}`} className="font-medium hover:underline">
                        {d.vehicleNo}
                      </Link>
                    ) : (
                      d.vehicleNo
                    )
                  ) : (
                    <span className="text-muted-foreground">—</span>
                  )}
                </TableCell>
                <TableCell className="text-muted-foreground hidden text-sm md:table-cell">{d.customerName || "—"}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Card>

      <Pagination
        page={q.page}
        pageSize={q.pageSize}
        totalCount={result.totalCount}
        basePath="/assets"
        searchParams={sp}
      />
    </div>
  );
}

/** One line per device installed on the vehicle (a vehicle can carry several); a dash when it has none. */
function DeviceLines({ a, pick, fallback }: { a: AssetDto; pick: (d: AssetDto["devices"][number]) => string; fallback?: string | null }) {
  if (a.devices.length === 0) return fallback ? <>{fallback}</> : <span className="text-muted-foreground">—</span>;
  return (
    <>
      {a.devices.map((d) => (
        <p key={d.deviceId}>{pick(d) || "—"}</p>
      ))}
    </>
  );
}
