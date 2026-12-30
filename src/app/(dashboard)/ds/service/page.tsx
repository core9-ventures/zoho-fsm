import type { Metadata } from "next";
import Link from "next/link";
import { SearchInput } from "@/components/data-table/search-input";
import { UrlSelect } from "@/components/data-table/url-select";
import { Pagination } from "@/components/data-table/pagination";
import { Chips, facet, norm, pageOf, sortRows, SortHead, sp, type SP } from "@/components/ds/domain/list-tools";
import { TamperTags, TypeBadge } from "@/components/ds/domain/record-bits";
import { MonthColumns, RecordFilters, RecordTable } from "@/components/ds/domain/record-table";
import {
  HBars,
  Kpi,
  LinkTabs,
  PageHeader,
  Panel,
  RagBadge,
  RagStack,
  RAG_BADGE,
  StatusBadge,
  urlWith,
} from "@/components/ds/domain/widgets";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDay } from "@/lib/ds/format";
import { requireUser } from "@/lib/ds/auth";
import { Button } from "@/components/ui/button";
import { can, canWriteRecords, fieldHidden } from "@/lib/ds/permissions";
import { SERVICE_TYPES, TAMPER } from "@/modules/ds/fleet/derive";
import {
  filterCases,
  filterRecords,
  lastMonths,
  monthLabel,
  readRecordFilter,
  vehiclesDone,
} from "@/modules/ds/fleet/records-filter";
import { PeriodPicker } from "@/components/ds/domain/period-picker";
import { PeriodVehicles } from "@/components/ds/domain/period-vehicles";
import { withSavedPeriod } from "@/lib/ds/period-cookie";
import { ZohoTickets } from "@/app/(dashboard)/ds/service/_components/zoho-tickets";
import { zohoTickets } from "@/modules/ds/integrations/zoho-tickets";
import { dbFor } from "@/lib/ds/auth";
import { periodLabel } from "@/modules/ds/fleet/period";
import { loadFleet, sortEntries, type Fleet } from "@/modules/ds/fleet";
import { BotPanel } from "@/components/bots/bot-panel";
import { ScreenWidgets } from "@/components/overview/screen-widgets";

export const metadata: Metadata = { title: "Service" };

const PATH = "/ds/service";

/** Service module (legacy views.js:182-213, cases.js:84-97). */
export default async function ServicePage({ searchParams }: { searchParams: Promise<SP> }) {
  const params = await withSavedPeriod(await searchParams);
  const user = await requireUser();
  const fleet = await loadFleet(user);
  const tab = sp(params, "tab") || "cycle";
  // Vehicles due this quarter: the same set the dashboard counts.
  const act = fleet.fVehicles.filter((v) => v.dueQ);
  const overdue = act.filter((v) => v.rag === "r").length;
  const hideTech = fieldHidden(user, "tech");
  // Exporting selected records needs `export`.
  const exp = can(user, "export");
  const hideDevice = fieldHidden(user, "device");
  // The tab's count is the list it opens: the cases of the chosen period.
  const pf = readRecordFilter((k) => sp(params, k));
  const casesInPeriod = filterCases(
    fleet.fCases,
    { src: "", comp: "", q: "", period: pf.period, from: pf.from, to: pf.to },
    fleet.vmap,
    fleet.today,
  ).length;

  const tabs = [
    { key: "cycle", label: overdue ? `Quarterly cycle · ${overdue} missed` : "Quarterly cycle" },
    { key: "records", label: "Service" },
    { key: "redo", label: "Extra visits (same quarter)" },
    ...(fieldHidden(user, "tamper") ? [] : [{ key: "tampering", label: "Tampering cases", count: casesInPeriod }]),
    { key: "requests", label: "Pending requests" },
  ];

  let body: React.ReactNode;
  if (tab === "cycle") body = <Cycle fleet={fleet} params={params} act={act} />;
  else if (tab === "tampering") body = <Tampering fleet={fleet} params={params} />;
  else {
    // The Redo tab lists the extra visits of a quarter (the rule), not records that happen to be logged as "Redo Service".
    const types = SERVICE_TYPES;
    const f = readRecordFilter((k) =>
      tab === "requests" && k === "status"
        ? "Scheduled"
        : tab === "requests" && k === "period"
          ? "all" // a request is open until it is done, whenever it was raised
          : tab === "redo" && k === "role"
            ? "Redo"
            : sp(params, k),
    );
    const rows = filterRecords(fleet.fRecords, types, f, fleet.vmap, fleet.today);
    body = (
      <div className="space-y-3">
        <RecordFilters
          path={PATH}
          params={params}
          f={f}
          statusRows={filterRecords(fleet.fRecords, types, { ...f, status: "" }, fleet.vmap, fleet.today)}
        />
        {tab === "requests" && <ServiceTickets user={user} />}
        {tab !== "requests" && (
          <PeriodVehicles
            title={`Vehicles done in this period · ${periodLabel(f.period, fleet.today, f.from, f.to)}`}
            vehicles={vehiclesDone(rows, fleet.vmap)}
            fileName={`vehicles-${tab === "redo" ? "redo" : "serviced"}-${f.period}.csv`}
            showDevice={!hideDevice}
          />
        )}
        <RecordTable
          canExport={exp}
          path={PATH}
          params={params}
          rows={rows}
          vmap={fleet.vmap}
          showType={tab !== "redo"}
          hideTech={hideTech}
          hideDevice={hideDevice}
        />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title="Service"
        note="Visits to vehicles. A vehicle needs one visit each quarter; any later visit in the same quarter is an extra visit."
        actions={
          canWriteRecords(user) ? (
            <Button asChild>
              <Link href="/ds/records/new?type=Service">Log service</Link>
            </Button>
          ) : undefined
        }
      />
      {/* Tabs keep the period, so a tab's count is the list it opens. */}
      <LinkTabs
        tabs={tabs}
        current={tab}
        hrefFor={(k) => urlWith(PATH, { tab: k === "cycle" ? "" : k, period: pf.period, from: pf.from, to: pf.to })}
      />
      {body}
    </div>
  );
}

function Cycle({ fleet, params, act }: { fleet: Fleet; params: SP; act: Fleet["fVehicles"] }) {
  const g = act.filter((v) => v.rag === "g").length;
  const a = act.filter((v) => v.rag === "a").length;
  const r = act.filter((v) => v.rag === "r").length;
  const done = act.filter((v) => v.servicedQ).length;
  const newQ = fleet.fVehicles.filter((v) => v.newQ).length;
  const f = { rag: sp(params, "rag"), done: sp(params, "done"), q: norm(sp(params, "search")) };
  const fr = (x: typeof f) =>
    act.filter(
      (v) =>
        (!x.rag || v.rag === x.rag) &&
        (!x.done || (x.done === "yes") === v.servicedQ) &&
        (!x.q || norm(`${v.plate}${v.transporter}${v.region}${v.fleet}`).includes(x.q)),
    );
  const rows = sortRows(fr(f), params, "nextDue", (v, field) => (v as Record<string, unknown>)[field]);
  const pg = pageOf(rows, params);
  const rc = facet(fr({ ...f, rag: "" }), (v) => v.rag);
  return (
    <div className="space-y-4">
      <BotPanel bot="service" />
      <div className="num-strip">
        <Kpi
          label="Due this quarter"
          value={act.length}
          hint="Active vehicles installed before this quarter"
          href={PATH}
        />
        <Kpi
          label="Serviced this quarter"
          value={`${done} of ${act.length}`}
          hint={`${act.length ? Math.round((done / act.length) * 100) : 0}% of vehicles due`}
          href={`${PATH}?done=yes`}
          tone="g"
        />
        <Kpi
          label="Not yet serviced"
          value={act.length - done}
          hint="Due this quarter, no visit yet"
          href={`${PATH}?done=no`}
          tone="a"
        />
        <Kpi
          label="Missed last quarter"
          value={r}
          hint="Due last quarter, no visit, still not done"
          href={`${PATH}?rag=r`}
          tone={r ? "r" : ""}
        />
        {/* No link: no list shows only these vehicles, and the whole fleet would not match the number. */}
        <Kpi label="New, due from next quarter" value={newQ} hint="Installed this quarter" />
      </div>
      <Card className="py-4">
        <CardContent className="space-y-2 px-4">
          <RagStack g={g} a={a} r={r} />
          <p className="text-muted-foreground text-xs">
            Every active vehicle needs one service per calendar quarter (Jan–Mar, Apr–Jun, Jul–Sep, Oct–Dec). Vehicles
            installed this quarter are due from next quarter. Green: serviced this quarter. Amber: still to do this
            quarter. Red: missed last quarter and still not done. A back-camera install counts as a service.
          </p>
        </CardContent>
      </Card>
      <ScreenWidgets counters={false} />
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <div className="sm:w-80">
          <SearchInput placeholder="Search vehicle, fleet, transporter or region" />
        </div>
        <Chips
          path={PATH}
          params={params}
          param="rag"
          options={["", "g", "a", "r"].map((k) => ({
            value: k,
            label: k ? RAG_BADGE[k].label : "All",
            count: k ? (rc[k] ?? 0) : fr({ ...f, rag: "" }).length,
          }))}
        />
        {f.done && (
          <Link
            href={urlWith(PATH, { rag: f.rag })}
            className="bg-primary text-primary-foreground rounded-full px-3 py-1 text-xs"
          >
            Serviced this quarter ✕
          </Link>
        )}
      </div>
      <Card className="py-0">
        <CardContent className="px-0">
          <Table>
            <TableHeader>
              <TableRow>
                <SortHead path={PATH} params={params} field="plate">
                  Vehicle
                </SortHead>
                <SortHead path={PATH} params={params} field="transporter">
                  Transporter
                </SortHead>
                <SortHead path={PATH} params={params} field="region">
                  Region
                </SortHead>
                <SortHead path={PATH} params={params} field="installDate">
                  Installation date
                </SortHead>
                <SortHead path={PATH} params={params} field="lastService">
                  Last service
                </SortHead>
                <SortHead path={PATH} params={params} field="nextDue">
                  Service due by
                </SortHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {pg.items.map((v) => (
                <TableRow key={v.id}>
                  <TableCell>
                    <Link
                      href={`/ds/fleet/${encodeURIComponent(v.id)}?tab=cycle`}
                      className="font-mono font-medium hover:underline"
                    >
                      {v.plate}
                    </Link>
                  </TableCell>
                  <TableCell>{v.transporter}</TableCell>
                  <TableCell>{v.region || "—"}</TableCell>
                  <TableCell>{formatDay(v.installDate || null)}</TableCell>
                  <TableCell>{formatDay(v.lastService || null)}</TableCell>
                  <TableCell
                    className={
                      v.rag === "r"
                        ? "text-red-600 dark:text-red-400"
                        : v.rag === "a"
                          ? "text-amber-600 dark:text-amber-400"
                          : ""
                    }
                  >
                    {formatDay(v.nextDue || null)}
                  </TableCell>
                  <TableCell>
                    <RagBadge rag={v.rag} />
                  </TableCell>
                </TableRow>
              ))}
              {!pg.items.length && (
                <TableRow>
                  <TableCell colSpan={7} className="text-muted-foreground py-8 text-center">
                    No vehicles match
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
      <Pagination page={pg.page} pageSize={pg.pageSize} totalCount={pg.total} basePath={PATH} searchParams={params} />
    </div>
  );
}

const CASE_SOURCES = ["Reported and visited", "Reported, no visit recorded", "Found on a field visit"];

function Tampering({ fleet, params }: { fleet: Fleet; params: SP }) {
  const rf = readRecordFilter((k) => sp(params, k));
  const f = {
    src: sp(params, "csrc"),
    comp: sp(params, "comp"),
    q: sp(params, "search"),
    period: rf.period,
    from: rf.from,
    to: rf.to,
  };
  const rows = filterCases(fleet.fCases, f, fleet.vmap, fleet.today);
  const tc: Record<string, number> = {};
  for (const c of rows) for (const t of c.tampering.length ? c.tampering : ["Not stated"]) tc[t] = (tc[t] ?? 0) + 1;
  const srcC = facet(filterCases(fleet.fCases, { ...f, src: "" }, fleet.vmap, fleet.today), (c) => c.src);
  const compRows = filterCases(fleet.fCases, { ...f, comp: "" }, fleet.vmap, fleet.today);
  const compC: Record<string, number> = {};
  for (const c of compRows)
    for (const t of c.tampering.length ? c.tampering : ["Not stated"]) compC[t] = (compC[t] ?? 0) + 1;
  const arch = fleet.casesAll.length - fleet.cases.length;
  const pg = pageOf(rows, params);
  return (
    <div className="space-y-4">
      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Cases by part tampered">
          <HBars
            rows={sortEntries(tc)}
            href={(l) =>
              urlWith(PATH, { tab: "tampering", comp: l, csrc: f.src, period: rf.period, from: rf.from, to: rf.to })
            }
          />
        </Panel>
        <Panel title="Cases per month">
          <MonthColumns
            data={lastMonths(fleet.today, 12).map((m) => [
              monthLabel(m),
              rows.filter((c) => c.date?.startsWith(m)).length,
            ])}
          />
        </Panel>
      </div>
      <Chips
        path={PATH}
        params={params}
        param="csrc"
        options={[
          { value: "", label: "All cases", count: Object.values(srcC).reduce((a, b) => a + b, 0) },
          ...CASE_SOURCES.map((s) => ({ value: s, label: s, count: srcC[s] ?? 0 })),
        ]}
      />
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        <div className="sm:w-80">
          <SearchInput placeholder="Search vehicle, transporter or part" />
        </div>
        <UrlSelect
          param="comp"
          label="Part"
          allLabel="All parts"
          options={[...TAMPER, "Not stated"].map((p) => ({ value: p, label: `${p} (${compC[p] ?? 0})` }))}
        />
        <PeriodPicker period={rf.period} from={rf.from} to={rf.to} />
      </div>
      <Card className="py-0">
        <CardContent className="px-0">
          <Table>
            <TableHeader>
              <TableRow>
                {[
                  "Reported on",
                  "Vehicle",
                  "Transporter",
                  "Parts tampered",
                  "How it was found",
                  "Matching field visit",
                  "Pictures",
                  "Status",
                ].map((h) => (
                  <TableHead key={h}>{h}</TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {pg.items.map((c) => {
                const n = c.rec ? c.rec.evidence.length + Object.keys(c.rec.links ?? {}).length : 0;
                return (
                  <TableRow key={c.id}>
                    <TableCell className="whitespace-nowrap">
                      <Link href={`/ds/service/cases/${encodeURIComponent(c.id)}`} className="hover:underline">
                        {formatDay(c.date)}
                      </Link>
                    </TableCell>
                    <TableCell>
                      <Link
                        href={`/ds/service/cases/${encodeURIComponent(c.id)}`}
                        className="font-mono font-medium hover:underline"
                      >
                        {c.plate || "Not named"}
                      </Link>
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {(c.vid && fleet.vmap[c.vid]?.transporter) || "—"}
                    </TableCell>
                    <TableCell>
                      {c.tampering.length ? (
                        <TamperTags items={c.tampering} />
                      ) : (
                        <span className="text-muted-foreground text-xs">Not specified</span>
                      )}
                    </TableCell>
                    <TableCell className="text-xs">
                      {c.src}
                      {c.followups.length > 0 && (
                        <span className="text-muted-foreground"> +{c.followups.length} follow-up</span>
                      )}
                    </TableCell>
                    <TableCell>
                      {c.rec ? (
                        <span className="space-x-1">
                          <TypeBadge type={c.rec.type} />
                          <span className="text-muted-foreground text-xs">{formatDay(c.rec.date ?? null)}</span>
                        </span>
                      ) : (
                        "—"
                      )}
                    </TableCell>
                    <TableCell>{n || <span className="text-xs text-amber-600">None yet</span>}</TableCell>
                    <TableCell>
                      <StatusBadge status={c.status} of="case" />
                    </TableCell>
                  </TableRow>
                );
              })}
              {!pg.items.length && (
                <TableRow>
                  <TableCell colSpan={8} className="text-muted-foreground py-8 text-center">
                    No tampering cases match
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
      <Pagination page={pg.page} pageSize={pg.pageSize} totalCount={pg.total} basePath={PATH} searchParams={params} />
      <p className="text-muted-foreground text-xs">
        {rows.length} case{rows.length === 1 ? "" : "s"} · one case per reported incident. A reported case is joined to
        any field visit on the same vehicle within 7 days.
        {arch ? ` ${arch} case${arch === 1 ? "" : "s"} on removed vehicles kept in their history only.` : ""}
      </p>
    </div>
  );
}

async function ServiceTickets({ user }: { user: Awaited<ReturnType<typeof requireUser>> }) {
  const z = await zohoTickets(dbFor(user), "Service");
  return (
    <ZohoTickets
      title="Service tickets from Zoho"
      open={z.open.length}
      closed={z.closed}
      rows={z.rows}
      vehicleHref={(p) => `/ds/fleet/${encodeURIComponent(p.replace(/[^A-Za-z0-9]/g, ""))}`}
    />
  );
}
