import type { Metadata } from "next";
import Link from "next/link";
import { Pagination } from "@/components/data-table/pagination";
import { SearchInput } from "@/components/data-table/search-input";
import { UrlSelect } from "@/components/data-table/url-select";
import { Chips, facet, norm, pageOf, sortRows, SortHead, sp, type SP } from "@/components/ds/domain/list-tools";
import { ClientName, Kpi, LinkTabs, PageHeader, RagBadge, RAG_BADGE, StatusBadge, urlWith } from "@/components/ds/domain/widgets";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDay } from "@/lib/ds/format";
import { requireUser } from "@/lib/ds/auth";
import { canWriteRecords, fieldHidden } from "@/lib/ds/permissions";
import { canMove } from "@/modules/ds/moves";
import { REGIONS, type DerivedVehicle } from "@/modules/ds/fleet/derive";
import { loadFleet } from "@/modules/ds/fleet";
import { BotPanel } from "@/components/bots/bot-panel";
import { ScreenWidgets } from "@/components/overview/screen-widgets";

export const metadata: Metadata = { title: "Fleet" };

const PATH = "/ds/fleet";
const count = <T,>(a: T[], ok: (x: T) => boolean) => a.filter(ok).length;
const coilOf = (v: DerivedVehicle) => (v.hw?.["Third Camera"] ? (v.backRedo === "Yes" ? "Yes" : "No") : null);

/** Fleet module (legacy views.js:56-96): Vehicles, Transporters, Regions. */
export default async function FleetPage({ searchParams }: { searchParams: Promise<SP> }) {
  const params = await searchParams;
  const user = await requireUser();
  const fleet = await loadFleet(user);
  const tab = sp(params, "tab") || "vehicles";
  const vs = fleet.fVehicles;
  const tabs = [
    { key: "vehicles", label: "Vehicles", count: vs.length },
    { key: "transporters", label: "Transporters", count: new Set(vs.map((v) => v.transporter)).size },
    { key: "regions", label: "Regions", count: new Set(vs.map((v) => v.region).filter(Boolean)).size },
  ];

  return (
    <div className="space-y-4">
      <PageHeader
        title="Vehicles"
        note="Every vehicle we track. Active means it has a device installed."
        actions={
          canWriteRecords(user) ? (
            <>
              {canMove(user) && !!vs.length && (
                <Button asChild variant="outline">
                  <Link href={urlWith("/ds/fleet/move", { fleet: sp(params, "fleet") })}>Move vehicles</Link>
                </Button>
              )}
              <Button asChild>
                <Link href="/ds/fleet/new">Add vehicle</Link>
              </Button>
            </>
          ) : undefined
        }
      />
      <BotPanel bot="fleet" />
      <div className="num-strip">
        <Kpi label="Vehicles" value={vs.length} hint={`${tabs[1].count} transporters`} href={PATH} />
        <Kpi
          label="Active"
          value={count(vs, (v) => v.fleetStatus === "Active")}
          hint="Device installed"
          href={urlWith(PATH, { status: "Active" })}
          tone="g"
        />
        <Kpi
          label="Waiting for a device"
          value={count(vs, (v) => v.fleetStatus === "Pending Installation")}
          href={urlWith(PATH, { status: "Pending Installation" })}
          tone="a"
        />
        <Kpi
          label="Service missed"
          value={count(vs, (v) => v.rag === "r")}
          hint="Not serviced last quarter"
          href={urlWith(PATH, { rag: "r" })}
          tone="r"
        />
        <Kpi
          label="Service to do"
          value={count(vs, (v) => v.rag === "a")}
          hint="Due this quarter, not done yet"
          href={urlWith(PATH, { rag: "a" })}
          tone="a"
        />
        <Kpi
          label="Tampering cases"
          value={vs.reduce((s, v) => s + v.tamperCount, 0)}
          hint="All time, these vehicles"
          href="/ds/service?tab=tampering"
        />
      </div>
      <ScreenWidgets counters={false} />
      <LinkTabs tabs={tabs} current={tab} hrefFor={(k) => urlWith(PATH, { tab: k === "vehicles" ? "" : k })} />
      {tab === "transporters" ? (
        <Transporters vs={vs} />
      ) : tab === "regions" ? (
        <Regions vs={vs} />
      ) : (
        <Vehicles fleet={fleet} params={params} hideDevice={fieldHidden(user, "device")} />
      )}
    </div>
  );
}

function Vehicles({
  fleet,
  params,
  hideDevice,
}: {
  fleet: Awaited<ReturnType<typeof loadFleet>>;
  params: SP;
  hideDevice: boolean;
}) {
  const f = {
    scope: sp(params, "scope"),
    status: sp(params, "status"),
    region: sp(params, "region"),
    fleet: sp(params, "fleet"),
    profile: sp(params, "profile"),
    rag: sp(params, "rag"),
    transporter: sp(params, "transporter"),
    coiling: sp(params, "coiling"),
    q: norm(sp(params, "search")),
  };
  const inT = (v: DerivedVehicle) => !fleet.scope.length || fleet.scope.includes(v.transporter || "(none)");
  // legacy views.js:62 srcOf: current fleet, vehicles outside the register, or removed vehicles
  const srcOf = (scope: string) =>
    scope === "outside"
      ? fleet.vehicles.filter((v) => v.fleetStatus === "Not in register" && inT(v))
      : scope === "removed"
        ? fleet.fRemoved
        : fleet.fVehicles;
  const match = (g: typeof f) => (v: DerivedVehicle) =>
    (!g.status || v.fleetStatus === g.status) &&
    (!g.region || v.region === g.region) &&
    (!g.profile || v.profile === g.profile) &&
    (!g.rag || v.rag === g.rag) &&
    (!g.transporter || (v.transporter || "Not recorded") === g.transporter) &&
    (!g.fleet || v.fleet === g.fleet) &&
    (!g.coiling || coilOf(v) === g.coiling) &&
    (!g.q ||
      norm(`${v.plate}${v.transporter}${v.region}${v.fleet}${v.devices.map((d) => d.serial).join("")}`).includes(g.q));
  const fr = (g: typeof f) => srcOf(g.scope).filter(match(g));
  const without = (k: keyof typeof f) => fr({ ...f, [k]: "" });

  const rows = sortRows(fr(f), params, "plate", (v, field) =>
    field === "devices" ? v.devices.map((d) => d.serial).join(",") : (v as Record<string, unknown>)[field],
  );
  const pg = pageOf(rows, params);
  const statusCounts = facet(without("status"), (v) => v.fleetStatus);
  const ragCounts = facet(without("rag"), (v) => v.rag);
  const opts = (
    rowsFor: DerivedVehicle[],
    key: (v: DerivedVehicle) => string | null | undefined,
    values?: string[],
  ) => {
    const c = facet(rowsFor, key);
    return (values ?? Object.keys(c).filter(Boolean).sort()).map((v) => ({ value: v, label: `${v} (${c[v] ?? 0})` }));
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        <div className="sm:w-80">
          <SearchInput placeholder="Search vehicle, fleet, transporter, region or device" />
        </div>
        <UrlSelect
          param="region"
          label="Region"
          allLabel="All regions"
          options={opts(without("region"), (v) => v.region, REGIONS)}
        />
        <UrlSelect
          param="fleet"
          label="Fleet type"
          allLabel="All fleet types"
          options={opts(without("fleet"), (v) => v.fleet)}
        />
        <UrlSelect
          param="profile"
          label="Hardware profile"
          allLabel="All hardware profiles"
          options={opts(without("profile"), (v) => v.profile)}
        />
        <UrlSelect
          param="coiling"
          label="Back camera coiling"
          allLabel="Back camera coiling: any"
          options={[
            { value: "Yes", label: `Coiling SOP done (${facet(without("coiling"), coilOf).Yes ?? 0})` },
            { value: "No", label: `Coiling SOP pending (${facet(without("coiling"), coilOf).No ?? 0})` },
          ]}
        />
        <UrlSelect
          param="transporter"
          label="Transporter"
          allLabel="All transporters"
          options={opts(without("transporter"), (v) => v.transporter || "Not recorded")}
        />
      </div>
      <Chips
        path={PATH}
        params={params}
        param="scope"
        options={[
          { value: "", label: "Current fleet", count: fr({ ...f, scope: "", status: "" }).length },
          {
            value: "outside",
            label: "Missing from the device list",
            count: fr({ ...f, scope: "outside", status: "" }).length,
          },
          {
            value: "removed",
            label: "Removed",
            count: fr({ ...f, scope: "removed", status: "" }).length,
          },
        ]}
      />
      {!f.scope && (
        <div className="flex flex-wrap gap-4">
          <Chips
            path={PATH}
            params={params}
            param="status"
            options={["", "Active", "Pending Installation"].map((s) => ({
              value: s,
              label: s || "All",
              count: s ? (statusCounts[s] ?? 0) : without("status").length,
            }))}
          />
          <Chips
            path={PATH}
            params={params}
            param="rag"
            options={["", "g", "a", "r"].map((k) => ({
              value: k,
              label: k ? RAG_BADGE[k].label : "Any service status",
              count: k ? (ragCounts[k] ?? 0) : without("rag").length,
            }))}
          />
        </div>
      )}

      <Card className="py-0">
        <CardContent className="px-0">
          <Table>
            <TableHeader>
              <TableRow>
                <SortHead path={PATH} params={params} field="plate">
                  Vehicle
                </SortHead>
                <SortHead path={PATH} params={params} field="fleet">
                  Fleet
                </SortHead>
                <SortHead path={PATH} params={params} field="transporter">
                  Transporter
                </SortHead>
                <SortHead path={PATH} params={params} field="region">
                  Region
                </SortHead>
                <SortHead path={PATH} params={params} field="profile">
                  Hardware profile
                </SortHead>
                <TableHead>Coiling SOP</TableHead>
                <SortHead path={PATH} params={params} field="fleetStatus">
                  Fleet status
                </SortHead>
                {!hideDevice && <TableHead>Installed device</TableHead>}
                <SortHead path={PATH} params={params} field="installDate">
                  Installed
                </SortHead>
                <SortHead path={PATH} params={params} field="lastService">
                  Last service
                </SortHead>
                <SortHead path={PATH} params={params} field="nextDue">
                  Next due
                </SortHead>
                <TableHead>Service</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {pg.items.map((v) => (
                <TableRow key={v.id}>
                  <TableCell>
                    <Link href={`/ds/fleet/${encodeURIComponent(v.id)}`} className="font-mono font-medium hover:underline">
                      {v.plate}
                    </Link>
                    <ClientName of={v} />
                  </TableCell>
                  <TableCell>{v.fleet || "—"}</TableCell>
                  <TableCell>{v.transporter || "—"}</TableCell>
                  <TableCell>{v.region || "—"}</TableCell>
                  <TableCell className="text-muted-foreground">{v.profile}</TableCell>
                  <TableCell>
                    {v.hw?.["Third Camera"] ? (
                      v.backRedo === "Yes" ? (
                        <Badge className="border-0 bg-emerald-600/15 text-emerald-700 dark:text-emerald-300">
                          Done
                        </Badge>
                      ) : (
                        <Badge className="border-0 bg-amber-500/15 text-amber-700 dark:text-amber-300">Pending</Badge>
                      )
                    ) : (
                      <span className="text-muted-foreground text-xs">No back camera</span>
                    )}
                  </TableCell>
                  <TableCell>
                    <StatusBadge status={v.fleetStatus} of="vehicle" />
                    {!!v.archivedReason && (
                      <p className="text-muted-foreground max-w-56 truncate text-xs" title={String(v.archivedReason)}>
                        {String(v.archivedReason)}
                      </p>
                    )}
                  </TableCell>
                  {!hideDevice && (
                    <TableCell className="font-mono text-xs">
                      {v.devices.map((d) => d.serial).join(", ") || "—"}
                    </TableCell>
                  )}
                  <TableCell>{formatDay(v.installDate || null)}</TableCell>
                  <TableCell>{formatDay(v.lastService || null)}</TableCell>
                  <TableCell>{formatDay(v.nextDue || null)}</TableCell>
                  <TableCell>
                    <RagBadge rag={v.rag} />
                  </TableCell>
                </TableRow>
              ))}
              {!pg.items.length && (
                <TableRow>
                  <TableCell colSpan={12} className="text-muted-foreground py-8 text-center">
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

function Transporters({ vs }: { vs: DerivedVehicle[] }) {
  const groups: Record<string, DerivedVehicle[]> = {};
  for (const v of vs) (groups[v.transporter || "(none)"] ??= []).push(v);
  const rows = Object.entries(groups)
    .map(([t, a]) => ({
      t,
      n: a.length,
      act: a.filter((v) => v.fleetStatus === "Active").length,
      prim: a.filter((v) => v.fleet === "Primary").length,
      od: a.filter((v) => v.rag === "r").length,
      due: a.filter((v) => v.rag === "a").length,
      tam: a.reduce((s, v) => s + v.tamperCount, 0),
      reg: [...new Set(a.map((v) => v.region).filter(Boolean))].join(", "),
    }))
    .sort((a, b) => b.n - a.n);
  return (
    <Card className="py-0">
      <CardContent className="px-0">
        <Table>
          <TableHeader>
            <TableRow>
              {["Transporter", "Regions", "Vehicles", "Primary", "Active", "Missed", "To do", "Tampering cases"].map(
                (h) => (
                  <TableHead key={h}>{h}</TableHead>
                ),
              )}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.t}>
                <TableCell>
                  <Link
                    href={urlWith(PATH, { transporter: r.t === "(none)" ? "Not recorded" : r.t })}
                    className="font-medium hover:underline"
                  >
                    {r.t}
                  </Link>
                </TableCell>
                <TableCell className="text-muted-foreground">{r.reg || "—"}</TableCell>
                <TableCell>{r.n}</TableCell>
                <TableCell>{r.prim}</TableCell>
                <TableCell>{r.act}</TableCell>
                <TableCell className={r.od ? "font-medium text-red-600 dark:text-red-400" : ""}>{r.od}</TableCell>
                <TableCell className={r.due ? "font-medium text-amber-600 dark:text-amber-400" : ""}>{r.due}</TableCell>
                <TableCell>{r.tam}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

function Regions({ vs }: { vs: DerivedVehicle[] }) {
  const groups: Record<string, DerivedVehicle[]> = {};
  for (const v of vs) (groups[v.region || "Unassigned"] ??= []).push(v);
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {Object.entries(groups)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([r, a]) => (
            <Kpi
              key={r}
              label={r}
              value={a.length}
              hint={`${a.filter((v) => v.fleetStatus === "Active").length} active · ${a.filter((v) => v.rag === "r").length} missed last quarter · ${new Set(a.map((v) => v.transporter)).size} transporters`}
              href={urlWith(PATH, { region: r === "Unassigned" ? "" : r })}
            />
          ))}
      </div>
      <p className="text-muted-foreground text-xs">
        Regions: South (Karachi, Hyderabad), Central (Lahore, Sheikhupura, Faisalabad), South Punjab (Multan, Rahim Yar
        Khan), North (Islamabad). Change a vehicle&apos;s region from its edit form.
      </p>
    </div>
  );
}
