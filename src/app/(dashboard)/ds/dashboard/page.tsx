import type { Metadata } from "next";
import Link from "next/link";
import { HBars, Kpi, PageHeader, Panel, RagStack, urlWith, type Tone } from "@/components/ds/domain/widgets";
import { dbFor, requireUser } from "@/lib/ds/auth";
import { clientTag } from "@/lib/ds/clients";
import { canWrite } from "@/lib/ds/permissions";
import { ScreenTabs } from "@/app/(dashboard)/ds/dashboard/_components/screen-tabs";
import { listBoards } from "@/modules/ds/boards";
import { dashboardContext } from "@/modules/ds/fleet";
import { loadFleet } from "@/modules/ds/fleet";
import { toVerify } from "@/modules/ds/copilot";
import { Button } from "@/components/ui/button";

export const metadata: Metadata = { title: "Dashboard" };

const quarterLabel = (q: string) => q.replace("-", " ");

type Tile = {
  key: string;
  svc?: boolean;
  label: string;
  value: React.ReactNode;
  hint: React.ReactNode;
  /** One plain line: what it means and how it is counted. */
  how?: string;
  href: string;
  tone?: Tone;
};

/** Ready-made dashboard (legacy views.js:3-49 / builder.js DASH_BY_CLIENT.ul). The custom builder comes in phase 7. */
export default async function DashboardPage() {
  const user = await requireUser();
  const fleet = await loadFleet(user);
  const c = dashboardContext(fleet);
  const hidden = new Set(user.hiddenWidgets);
  const monthLabel = new Date(`${c.month}-01T00:00:00Z`).toLocaleDateString("en-GB", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
  // Service widgets only mean something once the client logs services (legacy client.js:35 svcTracked).
  const svcTracked = fleet.records.some((r) => r.module === "Service");

  const tiles: Tile[] = [
    {
      key: "k_total",
      label: "Total fleet",
      value: c.totalFleet,
      hint: c.byFleet.map(([k, n]) => `${n} ${k}`).join(" · ") || "Vehicles in the fleet",
      href: "/ds/fleet",
    },
    {
      key: "k_active",
      label: "Active fleet",
      value: c.active,
      hint: "Device installed and live",
      how: "Vehicles with a device installed.",
      href: "/ds/fleet?status=Active",
      tone: "g",
    },
    {
      key: "k_outside",
      label: "Vehicles missing from the device list",
      value: c.outside,
      hint: "Serviced, but not on the device list",
      href: "/ds/fleet?scope=outside",
      tone: c.outside ? "a" : "",
    },
    {
      key: "k_pending",
      label: "Vehicles waiting for a device",
      value: c.pending,
      hint: "In the fleet, no device installed yet",
      href: "/ds/fleet?status=Pending+Installation",
      tone: c.pending ? "a" : "",
    },
    {
      key: "k_installed",
      label: "Installed devices",
      value: c.installedDevices,
      hint: `${c.installedDevices - c.installedCore9} ${clientTag(user.client)} · ${c.installedCore9} Core9`,
      how: "Devices fitted to a vehicle. It should equal the active fleet.",
      href: "/ds/inventory?stage=Installed",
    },
    {
      // The number is the list the tile opens: the vehicles still to do.
      key: "k_coiling",
      label: "Back camera wire coiling pending",
      value: c.coiling.total - c.coiling.done,
      hint: `${c.coiling.done} of ${c.coiling.total} vehicles with a back camera done`,
      href: "/ds/fleet?coiling=No",
      tone: c.coiling.total - c.coiling.done ? "a" : "g",
    },
    {
      key: "k_stock",
      label: "Devices in inventory",
      value: c.stock,
      hint: c.stockByStore.map(([k, n]) => `${n} ${k}`).join(" · ") || "No stock recorded",
      href: "/ds/inventory?stage=Available,Allocated,Repaired",
    },
    {
      key: "k_repair",
      label: "Devices under repair",
      value: c.underRepair,
      hint: "With repair vendor",
      href: "/ds/inventory?stage=Under+Repair",
    },
    {
      key: "k_await",
      label: "Devices awaiting repair",
      value: c.awaitingRepair,
      hint: "Taken out of vehicles, not yet with the repair vendor",
      href: "/ds/inventory?stage=Awaiting+Repair,Removed",
      tone: "a",
    },
    {
      key: "k_instm",
      label: "New installations this month",
      value: c.installsThisMonth,
      hint: monthLabel,
      href: "/ds/installation?period=month",
    },
    {
      key: "k_svcq",
      svc: true,
      label: "Serviced this quarter",
      value: `${c.servicedQ} of ${c.requiringService}`,
      hint: `${c.completionPct}% of vehicles due · ${c.notYetServiced} still to do · ${c.newThisQuarter} new, due from next quarter`,
      how: "Vehicles with at least one visit this quarter, out of the vehicles due.",
      href: "/ds/service?tab=cycle&done=yes",
    },
    {
      key: "k_notyet",
      svc: true,
      label: "Not yet serviced",
      value: c.notYetServiced,
      hint: "Due this quarter, no visit yet",
      how: "Vehicles due this quarter minus those serviced.",
      href: "/ds/service?tab=cycle&done=no",
      tone: c.notYetServiced ? "a" : "g",
    },
    {
      key: "k_redoq",
      svc: true,
      label: "Redo visits this quarter",
      value: c.redoThisQuarter,
      hint: "Extra visits to a vehicle after its first visit of the quarter",
      how: "Visits this quarter minus the vehicles serviced (every visit after a vehicle's first).",
      href: "/ds/service?tab=redo&period=quarter",
    },
    {
      key: "k_overdue",
      svc: true,
      // The vehicles the tile opens (same as the Service page): missed last quarter and still not visited.
      label: "Missed last quarter",
      value: c.missed.length,
      hint: `Still not done · ${c.missedLastQ} had no visit last quarter`,
      how: "Vehicles due last quarter with no visit in it, and none since.",
      href: "/ds/service?tab=cycle&rag=r",
      tone: c.missed.length ? "r" : "g",
    },
    {
      key: "k_tamper",
      label: "Tampering cases",
      value: c.tamper.total,
      hint: `${c.tamper.reported} reported · ${c.tamper.found} found on visits · ${c.tamper.vehicles} vehicles · ${c.tamper.open} open`,
      // All dates, as counted here: without it the list opens on the period last picked.
      href: "/ds/service?tab=tampering&period=all",
      tone: c.tamper.total ? "r" : "",
    },
    {
      key: "k_backlog",
      label: "Installation backlog",
      value: c.backlog,
      hint: `${c.pending} vehicles awaiting a device`,
      href: "/ds/installation?tab=backlog",
    },
    {
      key: "k_avail",
      label: "Devices ready to install",
      value: c.available,
      hint: "Available in store now",
      href: "/ds/inventory?stage=Available",
      tone: c.available < 5 ? "a" : "",
    },
  ];
  const show = (key: string, svc?: boolean) => !hidden.has(key) && (svcTracked || !svc);
  // The six numbers managers need first; every other tile stays under "More numbers".
  const MAIN = ["k_active", "k_svcq", "k_notyet", "k_redoq", "k_overdue", "k_installed"];
  const shown = tiles.filter((t) => show(t.key, t.svc));
  const main = MAIN.map((k) => shown.find((t) => t.key === k)).filter((t): t is Tile => !!t);
  const more = shown.filter((t) => !MAIN.includes(t.key));
  const tile = (t: Tile) => (
    <Kpi key={t.key} label={t.label} value={t.value} hint={t.hint} how={t.how} href={t.href} tone={t.tone} />
  );
  const missedSorted = [...c.missed].sort((a, b) => a.plate.localeCompare(b.plate));
  const cycleCells: [string, React.ReactNode, string][] = [
    ["Due this quarter", c.requiringService, "/ds/service?tab=cycle"],
    ["Serviced", c.servicedQ, "/ds/service?tab=cycle&done=yes"],
    ["Not yet serviced", c.notYetServiced, "/ds/service?tab=cycle&done=no"],
    ["Completion", `${c.completionPct}%`, "/ds/reports?rep=quarterly"],
  ];

  return (
    <div className="space-y-4">
      <PageHeader
        eyebrow={`Core9 Field Operations · ${user.client.name}`}
        title="Dashboard"
        note="The numbers that matter this quarter. Every vehicle needs one service per quarter."
        actions={<VerifyButton n={toVerify(fleet).length} />}
      />
      <ScreenTabs boards={await listBoards(dbFor(user), user)} current="" canShare={canWrite(user)} />

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">{main.map(tile)}</div>
      <p className="text-muted-foreground text-xs">
        Green = done, amber = still to do this quarter, red = missed. Click a number to see the vehicles behind it.
      </p>
      {more.length > 0 && (
        <details className="group">
          <summary className="text-primary cursor-pointer text-sm font-medium">More numbers ({more.length})</summary>
          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-6">
            {more.map(tile)}
          </div>
        </details>
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        {show("c_cycle", true) && (
          <Panel
            className="lg:col-span-2"
            title="Quarterly servicing cycle"
            extra={`${quarterLabel(c.quarter)} · active fleet ${c.active}`}
          >
            <RagStack g={c.serviced.length} a={c.toDo.length} r={c.missed.length} href="/ds/service?tab=cycle" />
            <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
              {cycleCells.map(([l, n, href]) => (
                <Link key={l} href={href} className="hover:bg-accent/50 rounded-md border p-3">
                  <p className="text-muted-foreground text-xs">{l}</p>
                  <p className="text-xl font-semibold tabular-nums">{n}</p>
                </Link>
              ))}
            </div>
          </Panel>
        )}
        {show("c_alerts", true) && (
          <Panel title="Missed last quarter, still not done" extra={c.missed.length}>
            {missedSorted.length ? (
              <ul className="space-y-1">
                {missedSorted.slice(0, 7).map((v) => (
                  <li key={v.id}>
                    <Link
                      href={`/ds/fleet/${v.id}`}
                      className="hover:bg-accent/50 flex items-center gap-2 rounded px-1 py-1 text-sm"
                    >
                      <span className="font-mono font-medium">{v.plate}</span>
                      <span className="text-muted-foreground truncate text-xs">{v.transporter}</span>
                      <span className="ml-auto shrink-0 text-xs text-red-600 dark:text-red-400">
                        Missed last quarter
                      </span>
                    </Link>
                  </li>
                ))}
                {missedSorted.length > 7 && (
                  <li>
                    <Link href="/ds/service?tab=cycle&rag=r" className="text-primary text-sm">
                      View all {missedSorted.length}
                    </Link>
                  </li>
                )}
              </ul>
            ) : (
              <p className="text-muted-foreground text-sm">No vehicles missed last quarter</p>
            )}
          </Panel>
        )}
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        {show("c_invstage") && (
          <Panel title="Inventory by stage">
            <HBars rows={c.byStage} href={(s) => urlWith("/ds/inventory", { stage: s })} />
          </Panel>
        )}
        {show("c_tamper") && (
          <Panel title="Tampering by component">
            <HBars
              rows={c.tamperByComponent}
              href={(s) => urlWith("/ds/service", { tab: "tampering", comp: s, period: "all" })}
            />
          </Panel>
        )}
        {show("c_trans") && (
          <Panel title="Current fleet by transporter">
            <HBars rows={c.byTransporter} href={(s) => urlWith("/ds/fleet", { transporter: s })} />
          </Panel>
        )}
      </div>
    </div>
  );
}

/** "To verify · n" (legacy verifyBtn): chatbot drafts waiting for a person. Hidden when there are none. */
function VerifyButton({ n }: { n: number }) {
  if (!n) return null;
  return (
    <Button asChild variant="outline" className="border-amber-500">
      <Link href="/ds/records/verify">
        To verify <span className="rounded bg-amber-500/20 px-1.5 text-xs">{n}</span>
      </Link>
    </Button>
  );
}
