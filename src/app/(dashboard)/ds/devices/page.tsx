import type { Metadata } from "next";
import Link from "next/link";
import { Pagination } from "@/components/data-table/pagination";
import { SearchInput } from "@/components/data-table/search-input";
import { UrlSelect } from "@/components/data-table/url-select";
import { Chips, facet, norm, pageOf, sortRows, SortHead, sp, type SP } from "@/components/ds/domain/list-tools";
import { ClientName, HBars, Kpi, LinkTabs, PageHeader, Panel, StatusBadge, urlWith } from "@/components/ds/domain/widgets";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDay } from "@/lib/ds/format";
import { requireUser } from "@/lib/ds/auth";
import { ownershipOptions, type ClientKey } from "@/lib/ds/clients";
import { canWriteDevices } from "@/lib/ds/permissions";
import { STAGES } from "@/modules/ds/fleet/derive";
import { loadFleet, sortEntries } from "@/modules/ds/fleet";
import { ScreenWidgets } from "@/components/overview/screen-widgets";

export const metadata: Metadata = { title: "Devices" };

const PATH = "/ds/devices";
const DEVICE_TYPES = ["DriveSense Device", "Front Camera", "Cabin Camera", "Third Camera", "Fourth Camera"];
const ownOf = (d: { [k: string]: unknown }) => (d.ownership as string) || "Not recorded";

/** Hardware module (legacy views.js:98-127): registry and ownership dashboard. */
export default async function DevicesPage({ searchParams }: { searchParams: Promise<SP> }) {
  const params = await searchParams;
  const user = await requireUser();
  const fleet = await loadFleet(user);
  const tab = sp(params, "tab") || "registry";

  return (
    <div className="space-y-4">
      <PageHeader
        eyebrow="Hardware module"
        title="Devices"
        note="Every tracking device by serial number, and where it is now."
        actions={
          canWriteDevices(user) ? (
            <Button asChild>
              <Link href="/ds/devices/new">Register device</Link>
            </Button>
          ) : undefined
        }
      />
      <StageCounters devices={fleet.fDevices} href={(s) => urlWith(PATH, { stage: s })} />
      <ScreenWidgets counters={false} />
      <LinkTabs
        tabs={[
          { key: "registry", label: "Hardware registry" },
          { key: "ownership", label: "Ownership dashboard" },
        ]}
        current={tab}
        hrefFor={(k) => urlWith(PATH, { tab: k === "registry" ? "" : k })}
      />
      {tab === "ownership" ? (
        <Ownership fleet={fleet} clientName={user.client.name} />
      ) : (
        <Registry fleet={fleet} params={params} client={user.client} />
      )}
    </div>
  );
}

/** Devices by stage, one counter each; repair groups the three repair stages (as on Inventory). */
function StageCounters({ devices, href }: { devices: { stage?: string | null }[]; href: (stage: string) => string }) {
  const st = facet(devices, (d) => d.stage);
  const n = (ss: string[]) => ss.reduce((a, s) => a + (st[s] ?? 0), 0);
  const repair = ["Removed", "Awaiting Repair", "Under Repair"];
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
      <Kpi label="Devices" value={devices.length} hint="Every serial in the register" href={href("")} />
      <Kpi label="Installed" value={n(["Installed"])} hint="On a vehicle" href={href("Installed")} tone="g" />
      <Kpi
        label="In stock"
        value={n(["Available", "Allocated", "Repaired"])}
        hint={`${n(["Available"])} available · ${n(["Allocated"])} allocated · ${n(["Repaired"])} repaired`}
        href={href("Available")}
      />
      <Kpi
        label="In repair"
        value={n(repair)}
        hint={repair.map((s) => `${s}: ${st[s] ?? 0}`).join(" · ")}
        tone={n(repair) ? "a" : ""}
      />
      <Kpi label="Scrapped" value={n(["Scrap"])} href={href("Scrap")} tone={n(["Scrap"]) ? "r" : ""} />
    </div>
  );
}

function Registry({
  fleet,
  params,
  client,
}: {
  fleet: Awaited<ReturnType<typeof loadFleet>>;
  params: SP;
  client: ClientKey;
}) {
  const ds = sp(params, "scope") === "history" ? fleet.devHist : fleet.fDevices;
  const plate = (vid: unknown) => (vid ? fleet.vmap[vid as string]?.plate : "") || "";
  const f = {
    type: sp(params, "type"),
    stage: sp(params, "stage"),
    own: sp(params, "own"),
    q: norm(sp(params, "search")),
  };
  const fr = (g: typeof f) =>
    ds.filter(
      (d) =>
        (!g.type || d.type === g.type) &&
        (!g.stage || d.stage === g.stage) &&
        (!g.own || ownOf(d) === g.own) &&
        (!g.q ||
          norm(`${d.serial}${d.model ?? ""}${d.imei ?? ""}${d.sim ?? ""}${plate(d.vid)}${d.location ?? ""}`).includes(
            g.q,
          )),
    );
  const rows = sortRows(fr(f), params, "serial", (d, field) =>
    field === "plate" ? plate(d.vid) : field === "own" ? ownOf(d) : (d as Record<string, unknown>)[field],
  );
  const pg = pageOf(rows, params);
  const stageCounts = facet(fr({ ...f, stage: "" }), (d) => d.stage);
  const opt = (rowsFor: typeof ds, key: (d: (typeof ds)[number]) => string | null | undefined, values: string[]) => {
    const c = facet(rowsFor, key);
    return values.map((v) => ({ value: v, label: `${v} (${c[v] ?? 0})` }));
  };
  return (
    <div className="space-y-3">
      <Chips
        path={PATH}
        params={params}
        param="stage"
        options={[
          { value: "", label: "All", count: fr({ ...f, stage: "" }).length },
          { value: "Installed", label: "Installed", count: stageCounts.Installed ?? 0 },
          { value: "Available", label: "In inventory", count: stageCounts.Available ?? 0 },
        ]}
      />
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        <div className="sm:w-80">
          <SearchInput placeholder="Search serial, IMEI, SIM, vehicle or location" />
        </div>
        <UrlSelect
          param="type"
          label="Device type"
          allLabel="All device types"
          options={opt(fr({ ...f, type: "" }), (d) => d.type, DEVICE_TYPES)}
        />
        <UrlSelect
          param="stage"
          label="Stage"
          allLabel="All stages"
          options={opt(fr({ ...f, stage: "" }), (d) => d.stage, STAGES)}
        />
        <UrlSelect
          param="own"
          label="Ownership"
          allLabel="All ownership"
          options={opt(fr({ ...f, own: "" }), ownOf, ["Not recorded", ...ownershipOptions(client)])}
        />
      </div>
      <Card className="py-0">
        <CardContent className="px-0">
          <Table>
            <TableHeader>
              <TableRow>
                <SortHead path={PATH} params={params} field="serial">
                  Serial number
                </SortHead>
                <SortHead path={PATH} params={params} field="type">
                  Type
                </SortHead>
                <SortHead path={PATH} params={params} field="model">
                  Model
                </SortHead>
                <SortHead path={PATH} params={params} field="stage">
                  Where is it
                </SortHead>
                <SortHead path={PATH} params={params} field="imei">
                  IMEI
                </SortHead>
                <SortHead path={PATH} params={params} field="sim">
                  SIM
                </SortHead>
                <SortHead path={PATH} params={params} field="plate">
                  Vehicle
                </SortHead>
                <SortHead path={PATH} params={params} field="installedOn">
                  Installed on
                </SortHead>
                <SortHead path={PATH} params={params} field="location">
                  Location
                </SortHead>
                <SortHead path={PATH} params={params} field="own">
                  Ownership
                </SortHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {pg.items.map((d) => (
                <TableRow key={d.serial}>
                  <TableCell>
                    <Link href={`/ds/devices/${encodeURIComponent(d.serial)}`} className="font-mono hover:underline">
                      {d.serial}
                    </Link>
                    {fleet.many && <ClientName of={{ client: fleet.deviceClient.get(d.serial) }} />}
                  </TableCell>
                  <TableCell>{d.type}</TableCell>
                  <TableCell className="text-muted-foreground">{(d.model as string) || "Not recorded"}</TableCell>
                  <TableCell>
                    <StatusBadge status={d.stage} />
                  </TableCell>
                  <TableCell className="font-mono text-xs">{(d.imei as string) || "—"}</TableCell>
                  <TableCell className="font-mono text-xs">{(d.sim as string) || "—"}</TableCell>
                  <TableCell>
                    {d.vid ? (
                      <Link href={`/ds/fleet/${encodeURIComponent(d.vid)}`} className="font-mono hover:underline">
                        {plate(d.vid) || "—"}
                      </Link>
                    ) : (
                      "—"
                    )}
                  </TableCell>
                  <TableCell>{formatDay((d.installedOn as string) || null)}</TableCell>
                  <TableCell className="text-muted-foreground">
                    {d.location || "—"}
                    {d.stage !== "Installed" && d.notes ? <div className="text-xs">{d.notes as string}</div> : null}
                  </TableCell>
                  <TableCell>{ownOf(d)}</TableCell>
                </TableRow>
              ))}
              {!pg.items.length && (
                <TableRow>
                  <TableCell colSpan={10} className="text-muted-foreground py-8 text-center">
                    No devices match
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

function Ownership({ fleet, clientName }: { fleet: Awaited<ReturnType<typeof loadFleet>>; clientName: string }) {
  const dv = fleet.devices;
  const inst = dv.filter((d) => d.stage === "Installed");
  const stock = dv.filter((d) => d.stage !== "Installed");
  const byStore: Record<string, number> = {};
  for (const d of stock) {
    const k = (d.store as string) || (d.location as string) || "Not recorded";
    byStore[k] = (byStore[k] ?? 0) + 1;
  }
  const ITEMS = ["GPS", "SD Card", "SIM", "Harness", "Front Camera", "Cabin Camera", "Third Camera"];
  const hw = (d: (typeof dv)[number]) => (d.hw ?? {}) as Record<string, boolean | undefined>;
  const comp = ITEMS.map((k) => ({
    k,
    inV: inst.filter((d) => hw(d)[k]).length,
    inS: stock.filter((d) => hw(d)[k]).length,
    missS: stock.filter((d) => hw(d)[k] === false).length,
  }));
  // legacy views.js:121 — inventory by store and note
  const byLoc: Record<string, number> = {};
  for (const d of stock) {
    const notes = (d.notes as string) || "";
    const k =
      notes && !/inventory/i.test(notes)
        ? `${d.store ?? ""} · ${notes.replace(/ - .*$/, "").slice(0, 40)}`
        : `${d.store ?? ""} · ${notes}`;
    byLoc[k] = (byLoc[k] ?? 0) + 1;
  }
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Kpi
          label={`${clientName} devices`}
          value={dv.length}
          hint={`${inst.length} installed · ${stock.length} in inventory`}
          href={PATH}
        />
        <Kpi
          label="Installed in fleet"
          value={inst.length}
          hint="One per vehicle in the device register"
          href={`${PATH}?stage=Installed`}
          tone="g"
        />
        <Kpi
          label="In inventory"
          value={stock.length}
          hint={Object.entries(byStore)
            .map(([k, n]) => `${n} ${k}`)
            .join(" · ")}
          href="/ds/inventory?stage=Available"
        />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title={`Hardware items on ${clientName} devices`}>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Item</TableHead>
                <TableHead>On installed devices</TableHead>
                <TableHead>On inventory devices</TableHead>
                <TableHead>Missing on inventory devices</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {comp.map((c) => (
                <TableRow key={c.k}>
                  <TableCell>{c.k}</TableCell>
                  <TableCell>
                    <b>{c.inV}</b> of {inst.length}
                  </TableCell>
                  <TableCell>
                    {c.inS} of {stock.length}
                  </TableCell>
                  <TableCell className={c.missS ? "text-amber-600" : ""}>{c.missS}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Panel>
        <Panel title="Inventory by location">
          <HBars rows={sortEntries(byLoc)} href={() => "/ds/inventory?stage=Available"} />
        </Panel>
      </div>
    </div>
  );
}
