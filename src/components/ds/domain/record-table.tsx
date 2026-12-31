import Link from "next/link";
import { Pagination } from "@/components/data-table/pagination";
import { SearchInput } from "@/components/data-table/search-input";
import { UrlSelect } from "@/components/data-table/url-select";
import { facet, hrefWith, pageOf, type SP } from "@/components/ds/domain/list-tools";
import { PeriodPicker } from "@/components/ds/domain/period-picker";
import { RoleBadge, TypeBadge } from "@/components/ds/domain/record-bits";
import { RecordAllBox, RecordBox, RecordSelection } from "@/components/ds/domain/record-selection";
import { ClientName, StatusBadge } from "@/components/ds/domain/widgets";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDay } from "@/lib/ds/format";
import { REC_STATUS, type DerivedRecord, type DerivedVehicle } from "@/modules/ds/fleet/derive";
import type { RecordFilter } from "@/modules/ds/fleet/records-filter";

/** Filter bar for record lists (legacy views.js:156 recFilters). */
export function RecordFilters({
  path,
  params,
  f,
  statusRows,
}: {
  path: string;
  params: SP;
  f: RecordFilter;
  statusRows: DerivedRecord[];
}) {
  const sc = facet(statusRows, (r) => r.status);
  const chips: [string, string][] = [];
  if (f.qtr) chips.push(["qtr", `${f.qtr.replace("-", " ")}`]);
  if (f.type) chips.push(["type", `${f.type} only`]);
  if (f.role) chips.push(["role", `Counted as ${f.role === "Redo" ? "an extra visit" : "a service"}`]);
  if (f.kind) chips.push(["kind", "New installations and reinstallations"]);
  if (f.transporter) chips.push(["transporter", `Transporter: ${f.transporter}`]);
  if (f.bill)
    chips.push(["bill", f.bill === "billed" ? "Billed" : f.bill === "unbilled" ? "Not billed" : "Billed twice"]);
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
      <div className="sm:w-80">
        <SearchInput placeholder="Search vehicle, fleet, transporter, region or device" />
      </div>
      <UrlSelect
        param="status"
        label="Status"
        allLabel="All statuses"
        options={REC_STATUS.map((s) => ({ value: s, label: `${s} (${sc[s] ?? 0})` }))}
      />
      <PeriodPicker period={f.period} from={f.from} to={f.to} />
      {chips.map(([k, label]) => (
        <Link
          key={k}
          href={hrefWith(path, params, { [k]: "" })}
          className="bg-primary text-primary-foreground rounded-full px-3 py-1 text-xs"
        >
          {label} ✕
        </Link>
      ))}
    </div>
  );
}

/** Record list (legacy views.js:164 recTable), with selection for invoicing and export. */
export function RecordTable({
  path,
  params,
  rows,
  vmap,
  showType,
  hideTech,
  hideDevice,
  canExport = false,
}: {
  path: string;
  params: SP;
  rows: DerivedRecord[];
  vmap: Record<string, DerivedVehicle>;
  showType: boolean;
  hideTech: boolean;
  hideDevice: boolean;
  canExport?: boolean;
}) {
  const pg = pageOf(rows, params);
  const selectable = canExport;
  const selRows = pg.items.map((r) => ({
    id: r.id,
    date: r.date ?? "",
    plate: r.plate ?? "",
    type: r.type,
    status: r.status ?? "",
    transporter: (r.vid && vmap[r.vid]?.transporter) || "",
  }));
  return (
    <div className="space-y-3">
      <RecordSelection rows={selRows} canExport={canExport}>
        <Card className="py-0">
          <CardContent className="px-0">
            <Table>
              <TableHeader>
                <TableRow>
                  {selectable && (
                    <TableHead className="w-8">
                      <RecordAllBox ids={pg.items.map((r) => r.id)} />
                    </TableHead>
                  )}
                  <TableHead>Date</TableHead>
                  <TableHead>Vehicle</TableHead>
                  {showType && <TableHead>Activity</TableHead>}
                  <TableHead>Status</TableHead>
                  <TableHead>Fleet</TableHead>
                  <TableHead>Transporter</TableHead>
                  {!hideDevice && <TableHead>Device</TableHead>}
                  {!hideTech && <TableHead>Technician</TableHead>}
                  <TableHead>Evidence</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {pg.items.map((r) => {
                  const v = r.vid ? vmap[r.vid] : undefined;
                  const n = r.evidence.length + Object.keys(r.links ?? {}).length;
                  return (
                    <TableRow key={r.id}>
                      {selectable && (
                        <TableCell>
                          <RecordBox id={r.id} />
                        </TableCell>
                      )}
                      <TableCell className="whitespace-nowrap">
                        <Link href={`/ds/records/${encodeURIComponent(r.id)}`} className="hover:underline">
                          {formatDay(r.date ?? null)}
                        </Link>
                      </TableCell>
                      <TableCell>
                        <Link
                          href={`/ds/records/${encodeURIComponent(r.id)}`}
                          className="font-mono font-medium hover:underline"
                        >
                          {r.plate || "—"}
                        </Link>
                        <ClientName of={v} />
                      </TableCell>
                      {showType && (
                        <TableCell className="space-x-1">
                          <TypeBadge type={r.type} role={r.svcRole} />
                          <RoleBadge role={r.svcRole} />
                        </TableCell>
                      )}
                      <TableCell>
                        <StatusBadge status={r.status} of="record" />
                      </TableCell>
                      <TableCell className="text-muted-foreground">{v?.fleet || "—"}</TableCell>
                      <TableCell className="text-muted-foreground">{v?.transporter || "—"}</TableCell>
                      {!hideDevice && (
                        <TableCell className="font-mono text-xs">{r.newDevice || r.device || "—"}</TableCell>
                      )}
                      {!hideTech && <TableCell>{r.techName || "—"}</TableCell>}
                      <TableCell>{n ? n : <span className="text-xs text-amber-600">None</span>}</TableCell>
                    </TableRow>
                  );
                })}
                {!pg.items.length && (
                  <TableRow>
                    <TableCell colSpan={9} className="text-muted-foreground py-8 text-center">
                      No records match
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </RecordSelection>
      <Pagination page={pg.page} pageSize={pg.pageSize} totalCount={pg.total} basePath={path} searchParams={params} />
    </div>
  );
}

/** Columns per month (legacy cols()). */
export function MonthColumns({ data }: { data: [string, number][] }) {
  const max = Math.max(1, ...data.map(([, n]) => n));
  return (
    <div className="flex h-36 items-end gap-1">
      {data.map(([label, n]) => (
        <div key={label} className="flex flex-1 flex-col items-center gap-1" title={`${label}: ${n}`}>
          <span className="text-muted-foreground text-xs tabular-nums">{n || ""}</span>
          <div className="bg-primary reveal-up w-full rounded-t" style={{ height: `${(n / max) * 100}px` }} />
          <span className="text-muted-foreground text-xs">{label}</span>
        </div>
      ))}
    </div>
  );
}
