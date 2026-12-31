import Link from "next/link";
import { sp, type SP } from "@/components/ds/domain/list-tools";
import { MonthColumns, RecordFilters, RecordTable } from "@/components/ds/domain/record-table";
import { HBars, Kpi, LinkTabs, PageHeader, Panel, StatusBadge, urlWith } from "@/components/ds/domain/widgets";
import { formatDay } from "@/lib/ds/format";
import { requireUser, type CurrentUser } from "@/lib/ds/auth";
import { Button } from "@/components/ui/button";
import { OldInstallationButton } from "@/components/ds/domain/old-installation-button";
import { canAddOldInstallations } from "@/modules/ds/records/records.track";
import { FitLoanButton } from "./fit-loan-button";
import { can, canWriteDevices, canWriteRecords, fieldHidden } from "@/lib/ds/permissions";
import { loanFits } from "@/modules/ds/devices";
import { INSTALL_TYPES } from "@/modules/ds/fleet/derive";
import {
  filterRecords,
  lastMonths,
  monthLabel,
  readRecordFilter,
  recordsPerMonth,
  vehiclesDone,
} from "@/modules/ds/fleet/records-filter";
import { PeriodVehicles } from "@/components/ds/domain/period-vehicles";
import { dbFor } from "@/lib/ds/auth";
import { withSavedPeriod } from "@/lib/ds/period-cookie";
import { ZohoTickets } from "../../inventory/_components/zoho-tickets";
import { zohoTickets } from "@/modules/ds/integrations/zoho-tickets";
import { periodLabel } from "@/modules/ds/fleet/period";
import { loadFleet, sortEntries } from "@/modules/ds/fleet";
import { ScreenWidgets } from "@/components/overview/screen-widgets";

const TABS: [string, string, string[] | null][] = [
  ["new", "New Installation", ["New Installation"]],
  ["re", "Reinstallation", ["Reinstallation"]],
  ["rr", "Removal & Replacement", ["Device Removal", "Device Replacement"]],
  ["all", "All installation records", INSTALL_TYPES],
  ["backlog", "Installation backlog", null],
];

/**
 * Installation module (legacy views.js:165-180). Shown at /ds/installation (DriveSense-only people) and, for FieldServe
 * staff, as the "DriveSense clients" tab of Operations › Installations (`path` = that page, `embedded` = no own header).
 * It only reads DriveSense visits (ServiceRecord); FieldServe's own Installation records are never touched.
 */
export async function InstallationView({
  searchParams,
  path,
  embedded = false,
}: {
  searchParams: SP;
  path: string;
  embedded?: boolean;
}) {
  const PATH = path;
  const params = await withSavedPeriod(searchParams);
  const user = await requireUser();
  const fleet = await loadFleet(user);
  const tabKey = sp(params, "tab") || "new";
  const [key, label, types] = TABS.find((t) => t[0] === tabKey) ?? TABS[0];

  const old = canAddOldInstallations(user) && (
    <OldInstallationButton
      vehicles={Object.values(fleet.vmap).filter((v) => fleet.vOk(v.id)).map((v) => ({ id: v.id, plate: v.plate }))}
      photos={can(user, "pics") && !fieldHidden(user, "pics")}
    />
  );

  return (
    <div className="space-y-4">
      {embedded ? (
        canWriteRecords(user) && (
          <div className="flex flex-wrap justify-end gap-2">
            {old}
            <Button asChild>
              <Link href="/ds/records/new?type=New+Installation">New installation record</Link>
            </Button>
          </div>
        )
      ) : (
        <PageHeader
          title="Installation"
          note="New installations, re-installs, replacements and removals."
          actions={
            canWriteRecords(user) ? (
              <>
                {old}
                <Button asChild>
                  <Link href="/ds/records/new?type=New+Installation">New installation record</Link>
                </Button>
              </>
            ) : undefined
          }
        />
      )}
      <InstallCounters fleet={fleet} path={PATH} />
      <ScreenWidgets counters={false} />
      <LinkTabs
        tabs={TABS.map(([k, l]) => ({ key: k, label: l }))}
        current={key}
        hrefFor={(k) => urlWith(PATH, { tab: k === "new" ? "" : k })}
      />
      {types ? (
        <Records
          fleet={fleet}
          params={params}
          types={types}
          label={label}
          showType={key === "rr" || key === "all"}
          hideTech={fieldHidden(user, "tech")}
          exp={can(user, "export")}
          hideDevice={fieldHidden(user, "device")}
          path={PATH}
        />
      ) : (
        <>
          <Backlog fleet={fleet} user={user} />
          <InstallTickets user={user} />
        </>
      )}
    </div>
  );
}

/** This month's submitted installation work by kind, and what is still waiting. */
function InstallCounters({ fleet, path: PATH }: { fleet: Awaited<ReturnType<typeof loadFleet>>; path: string }) {
  const month = fleet.today.slice(0, 7);
  const done = (types: string[]) =>
    fleet.fRecords.filter((r) => r.status === "Submitted" && types.includes(r.type) && (r.date ?? "").startsWith(month))
      .length;
  const waiting = fleet.fVehicles.filter((v) => v.fleetStatus === "Pending Installation").length;
  const open = fleet.fRecords.filter((r) => r.module === "Installation" && r.status !== "Submitted").length;
  const backlog = urlWith(PATH, { tab: "backlog" });
  return (
    <div className="num-strip">
      <Kpi label="New installs this month" value={done(["New Installation"])} tone="g" href={PATH} />
      <Kpi label="Re-installs this month" value={done(["Reinstallation"])} href={urlWith(PATH, { tab: "re" })} />
      <Kpi
        label="Removals & replacements"
        value={done(["Device Removal", "Device Replacement"])}
        hint="This month"
        href={urlWith(PATH, { tab: "rr" })}
      />
      <Kpi label="Waiting for a device" value={waiting} href={backlog} tone={waiting ? "a" : ""} />
      <Kpi label="Open installation records" value={open} hint="Not submitted yet" href={backlog} />
    </div>
  );
}

function Records({
  fleet,
  params,
  types,
  label,
  showType,
  hideTech,
  hideDevice,
  exp,
  path: PATH,
}: {
  path: string;
  fleet: Awaited<ReturnType<typeof loadFleet>>;
  params: SP;
  types: string[];
  label: string;
  showType: boolean;
  hideTech: boolean;
  hideDevice: boolean;
  exp: boolean;
}) {
  const f = readRecordFilter((k) => sp(params, k));
  const rows = filterRecords(fleet.fRecords, types, f, fleet.vmap, fleet.today);
  const sub = rows.filter((r) => r.status === "Submitted");
  // Same query as Reports: submitted records of this tab's types per month, whatever the list filters are.
  const perMonth = recordsPerMonth(fleet.fRecords, types, lastMonths(fleet.today, 12));
  const byT: Record<string, number> = {};
  for (const r of sub) {
    const t = (r.vid && fleet.vmap[r.vid]?.transporter) || "(none)";
    byT[t] = (byT[t] ?? 0) + 1;
  }
  return (
    <div className="space-y-4">
      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title={`${label} per month`}>
          <MonthColumns data={perMonth.map(([m, n]) => [monthLabel(m), n])} />
        </Panel>
        <Panel title="By transporter">
          {/* Each bar opens the records it counts: this tab, this period, submitted, that transporter. */}
          <HBars
            rows={sortEntries(byT).slice(0, 7)}
            href={(t) =>
              urlWith(PATH, {
                tab: sp(params, "tab"),
                period: f.period,
                from: f.from,
                to: f.to,
                status: "Submitted",
                transporter: t,
              })
            }
          />
        </Panel>
      </div>
      <RecordFilters
        path={PATH}
        params={params}
        f={f}
        statusRows={filterRecords(fleet.fRecords, types, { ...f, status: "" }, fleet.vmap, fleet.today)}
      />
      <PeriodVehicles
        title={`Vehicles done in this period · ${periodLabel(f.period, fleet.today, f.from, f.to)}`}
        vehicles={vehiclesDone(rows, fleet.vmap)}
        fileName={`vehicles-${label.toLowerCase().replace(/\W+/g, "-")}-${f.period}.csv`}
        showDevice={!hideDevice}
      />
      <RecordTable
        canExport={exp}
        path={PATH}
        params={params}
        rows={rows}
        vmap={fleet.vmap}
        showType={showType}
        hideTech={hideTech}
        hideDevice={hideDevice}
      />
    </div>
  );
}

async function Backlog({ fleet, user }: { fleet: Awaited<ReturnType<typeof loadFleet>>; user: CurrentUser }) {
  const open = fleet.fRecords.filter((r) => r.module === "Installation" && r.status !== "Submitted");
  const pend = fleet.fVehicles.filter((v) => v.fleetStatus === "Pending Installation");
  // A Core9 device named when the vehicle's device went for repair ("Core9 - 67151502"), never fitted.
  const fits = new Map((await loanFits(dbFor(user), fleet)).map((f) => [f.vid, f]));
  const canFit = canWriteDevices(user);
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Panel title="Vehicles awaiting a device" extra={pend.length}>
        {pend.length ? (
          <ul className="divide-y">
            {pend.map((v) => {
              const f = fits.get(v.id);
              return (
                <li key={v.id} className="flex flex-wrap items-center gap-2">
                  <Link
                    href={`/ds/fleet/${encodeURIComponent(v.id)}`}
                    className="hover:bg-accent/50 block min-w-0 grow px-1 py-2"
                  >
                    <div className="font-mono font-medium">{v.plate}</div>
                    <div className="text-muted-foreground text-xs">
                      {v.transporter || "—"} · {v.region}
                    </div>
                    {f && (
                      <div className="text-xs text-amber-600 dark:text-amber-400">
                        Device <span className="font-mono">{f.oldSerial}</span> went for repair with Core9 device{" "}
                        <span className="font-mono">{f.newSerial}</span> named in its place, not fitted yet
                      </div>
                    )}
                  </Link>
                  {f && canFit && <FitLoanButton vid={v.id} oldSerial={f.oldSerial} newSerial={f.newSerial} />}
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="text-muted-foreground text-sm">
            No vehicles are waiting for a device. New vehicles added to the fleet appear here until a device is
            installed.
          </p>
        )}
      </Panel>
      <Panel title="Open installation records" extra={open.length}>
        {open.length ? (
          <ul className="divide-y">
            {open.map((r) => (
              <li key={r.id}>
                <Link
                  href={`/ds/records/${encodeURIComponent(r.id)}`}
                  className="hover:bg-accent/50 flex items-center gap-2 px-1 py-2"
                >
                  <div className="grow">
                    <div className="font-mono font-medium">{r.plate}</div>
                    <div className="text-muted-foreground text-xs">
                      {r.type} · {formatDay(r.date ?? null)}
                    </div>
                  </div>
                  <StatusBadge status={r.status} of="record" />
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground text-sm">No scheduled or in-progress installations</p>
        )}
      </Panel>
    </div>
  );
}

async function InstallTickets({ user }: { user: Awaited<ReturnType<typeof requireUser>> }) {
  const z = await zohoTickets(dbFor(user), "Installation");
  return (
    <ZohoTickets
      title="Installation and removal tickets from Zoho"
      open={z.open.length}
      closed={z.closed}
      rows={z.rows}
      vehicleHref={(p) => `/ds/fleet/${encodeURIComponent(p.replace(/[^A-Za-z0-9]/g, ""))}`}
    />
  );
}
