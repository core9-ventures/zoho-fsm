import type { Metadata } from "next";
import Link from "next/link";
import { NewEntryForm } from "./new-entry-form";
import { NdStatusBadge, whenIn } from "../nd-shared";
import { ClickableRow } from "../../installations/clickable-row";
import { DateRangeFilter } from "@/components/data-table/date-range-filter";
import { Pagination } from "@/components/data-table/pagination";
import { SearchInput } from "@/components/data-table/search-input";
import { UrlSelect } from "@/components/data-table/url-select";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { dbFor, requirePagePermission, requireRole, requireUser } from "@/lib/auth";
import { soFar } from "@/lib/pagination";
import {
  ND_STATUS_LABEL,
  ND_TEST_STATUSES,
  ndEntryListQuerySchema,
  ndService,
  ndSource,
  ndSourceIsLive,
  type NdSite,
  type NdVehicle,
} from "@/modules/nd";
import { ScreenWidgets } from "@/components/overview/screen-widgets";

export const metadata: Metadata = { title: "Pre-trip inspection · ND" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function NdEntriesPage({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const user = await requireUser();
  requireRole(user, ["ADMIN", "DISPATCHER", "GATE_STAFF"]);
  requirePagePermission(user, "/nd/entries");
  const db = dbFor(user);
  const problem = await ndService.plantProblem(db, user);
  if (problem)
    return (
      <div className="mx-auto max-w-xl space-y-2">
        <h1 className="text-2xl font-semibold tracking-tight">Pre-trip inspection</h1>
        <p role="alert" className="text-muted-foreground">
          {problem}
        </p>
      </div>
    );
  const q = soFar(ndEntryListQuerySchema.parse(sp));
  const live = ndSourceIsLive();
  // The dropdowns come from DriveSense when it is set up; if it cannot be reached, the page still shows the entries.
  const lists = (async (): Promise<{ sites: NdSite[]; vehicles: NdVehicle[]; error: string | null }> => {
    try {
      const sites = await ndService.sites(db, user);
      const vehicles = (await ndSource.vehicles(sites.length === 1 ? sites[0].code : undefined)).filter((v) =>
        sites.some((s) => s.code === v.site),
      );
      return { sites, vehicles, error: null };
    } catch (err) {
      return { sites: [], vehicles: [], error: err instanceof Error ? err.message : "The plant and vehicle lists could not be loaded." };
    }
  })();
  const [{ sites, vehicles, error: listError }, result, counts, company] = await Promise.all([
    lists,
    ndService.listEntries(db, user, q),
    ndService.counts(db, user),
    db.company.findFirst({ select: { timeZone: true } }),
  ]);
  const tz = company?.timeZone || "Asia/Karachi";
  const linkWith = (status?: string) => {
    const next = new URLSearchParams();
    for (const [k, v] of Object.entries(sp)) if (typeof v === "string" && k !== "page" && k !== "status") next.set(k, v);
    if (status) next.set("status", status);
    const s = next.toString();
    return `/nd/entries${s ? `?${s}` : ""}`;
  };
  const cards = [
    { label: "All entries", value: counts.ALL, href: linkWith(), active: !q.status, tone: "" },
    ...ND_TEST_STATUSES.map((s) => ({
      label: ND_STATUS_LABEL[s],
      value: counts[s],
      href: linkWith(s),
      active: q.status === s,
      tone: s === "OK" ? "text-emerald-600" : s === "NOT_OK" ? "text-red-600" : s === "ESCALATED" ? "text-purple-600" : "text-amber-600",
    })),
  ];

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Pre-trip inspection</h1>
        <p className="text-muted-foreground text-sm">
          The ND technician sends the vehicle with its Bilty photo; the bot tests the vehicle before its trip.{" "}
          {live
            ? "Plants and vehicles come from DriveSense (trips of yesterday, today and tomorrow that are still open)."
            : "Dropdowns use dummy data until DriveSense is set up."}
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">New entry</CardTitle>
        </CardHeader>
        <CardContent>
          {listError ? (
            <p role="alert" className="text-destructive text-sm">
              {listError}
            </p>
          ) : (
            <NewEntryForm sites={sites} vehicles={vehicles} />
          )}
        </CardContent>
      </Card>

      <div className="num-strip" aria-label="Counts">
        {cards.map((c) => (
          <Link
            key={c.label}
            href={c.href}
            className={`bg-card hover:border-primary/60 rounded-lg border px-3 py-2 transition-colors ${
              c.active ? "border-primary ring-primary/30 ring-1" : ""
            }`}
          >
            <p className="text-muted-foreground truncate text-xs">{c.label}</p>
            <p className={`text-xl font-semibold tabular-nums ${c.tone}`}>{c.value.toLocaleString()}</p>
          </Link>
        ))}
      </div>
      <ScreenWidgets counters={false} />

      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        <SearchInput placeholder="Search vehicle, transporter, device" />
        {sites.length > 1 && (
          <UrlSelect param="site" label="Plant" allLabel="All plants" options={sites.map((s) => ({ value: s.code, label: s.name }))} />
        )}
        <UrlSelect
          param="status"
          label="Test"
          allLabel="All results"
          options={ND_TEST_STATUSES.map((s) => ({ value: s, label: ND_STATUS_LABEL[s] }))}
        />
        <DateRangeFilter label="Date" />
      </div>

      <Card className="overflow-hidden p-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Date</TableHead>
              <TableHead>Vehicle</TableHead>
              <TableHead className="hidden md:table-cell">Plant</TableHead>
              <TableHead className="hidden md:table-cell">Transporter</TableHead>
              <TableHead>Test</TableHead>
              <TableHead className="hidden sm:table-cell">Tries</TableHead>
              <TableHead className="hidden lg:table-cell">Files</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {result.items.length === 0 ? (
              <TableRow>
                <TableCell colSpan={7} className="text-muted-foreground py-10 text-center">
                  No entries yet. Submit one above, or send a vehicle number in the ND team chat.
                </TableCell>
              </TableRow>
            ) : (
              result.items.map((e) => (
                <ClickableRow key={e.id} href={`/nd/entries/${e.id}`}>
                  <TableCell className="whitespace-nowrap">{whenIn(e.createdAt, tz)}</TableCell>
                  <TableCell className="font-medium">{e.vehicleNo}</TableCell>
                  <TableCell className="hidden md:table-cell">{e.site}</TableCell>
                  <TableCell className="hidden md:table-cell">{e.transporter ?? "—"}</TableCell>
                  <TableCell>
                    <NdStatusBadge status={e.testStatus} />
                  </TableCell>
                  <TableCell className="hidden tabular-nums sm:table-cell">{e.attempts}</TableCell>
                  <TableCell className="text-muted-foreground hidden lg:table-cell">{e.files.length}</TableCell>
                </ClickableRow>
              ))
            )}
          </TableBody>
        </Table>
      </Card>
      <Pagination page={result.page} pageSize={result.pageSize} totalCount={result.totalCount} basePath="/nd/entries" searchParams={sp} />
    </div>
  );
}
