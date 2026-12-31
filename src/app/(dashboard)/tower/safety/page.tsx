import type { Metadata } from "next";
import { Counters, Empty, Freshness, MAX_ROWS, More, one, PausedNote, Pills, STATE, Tabs, time, TONE, VehicleCell, type SP } from "../tower-bits";
import { CaseButtons, OpenCase, ReviewButtons } from "../tower-controls";
import { Badge } from "@/components/ui/badge";
import { explain } from "@/lib/explain";
import { Card } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { dbFor, requirePagePermission, requireRole, requireUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import {
  CASE_STAGE_LABEL,
  DRIVER_DAY,
  inHealthTab,
  NOISY_DAY,
  OUTCOME_LABEL,
  SAFETY_TYPES,
  SCORE_DAYS,
  SEVERITY,
  towerService,
  towerView,
  typesOf,
  type Severity,
  type TowerVehicleRow,
  towerIsLive,
} from "@/modules/tower";
import { BotPanel } from "@/components/bots/bot-panel";
import { ScreenWidgets } from "@/components/overview/screen-widgets";

export const metadata: Metadata = { title: "Safety alerts" };
export const dynamic = "force-dynamic";

const TABS = ["alerts", "risk", "cover", "cases"] as const;
const STATUSES: Record<string, string> = { NEW: "Not reviewed", VALID: "Valid", FALSE: "False alert" };
const SEVERITIES = Object.keys(SEVERITY) as Severity[];
const SEV_TONE: Record<Severity, string> = { HIGH: TONE.red, MEDIUM: TONE.amber, LOW: TONE.grey };
const RED = "text-red-600 dark:text-red-400";
const AMBER = "text-amber-600 dark:text-amber-400";

export default async function TowerSafetyPage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const user = await requireUser();
  requireRole(user, ["ADMIN", "DISPATCHER"]);
  requirePagePermission(user, "/tower/safety");
  const edit = !user.customRoleId || hasPermission(user.permissions, "tower:edit");
  const db = dbFor(user);
  const { filter, client, clients } = await towerView(db, user, one(sp.customer));
  const search = one(sp.search).trim();
  const tab = TABS.find((t) => t === sp.tab) ?? "alerts";
  const severity = SEVERITIES.find((s) => s === sp.severity);
  const show = sp.show === "noisy" || sp.show === "driver" ? sp.show : "";
  const status = Object.keys(STATUSES).find((s) => s === sp.status);
  const f = { ...filter, search };

  const [alerts, highNew, vehicles, points, allCases] = await Promise.all([
    towerService.alerts(db, user, { ...f, types: severity && typesOf(severity), status, take: tab === "alerts" ? MAX_ROWS : 0 }),
    towerService.alerts(db, user, { ...f, types: typesOf("HIGH"), status: "NEW", take: 0 }),
    towerService.health(db, user, f),
    towerService.points(db),
    towerService.cases(db, user, f),
  ]);
  const words = search.toLowerCase();
  const cases = allCases.filter((c) => !words || [c.vehicle.plate, c.vehicle.transporter].some((x) => x?.toLowerCase().includes(words)));
  const open = new Set(allCases.filter((c) => !c.closedAt).map((c) => c.vehicleId));
  const noCover = vehicles.filter((v) => inHealthTab(v, "nocover"));
  const risk = vehicles
    .flatMap((v) => {
      const p = points.get(v.id);
      return p ? [{ ...v, ...p }] : [];
    })
    .filter((v) => !show || (show === "noisy" ? v.high > NOISY_DAY * SCORE_DAYS : v.driver > DRIVER_DAY * SCORE_DAYS))
    .sort((a, b) => b.points - a.points || a.plate.localeCompare(b.plate));
  const newest = vehicles.reduce<Date | null>(
    (a, r) => (r.tower?.alertsReadAt && (!a || r.tower.alertsReadAt > a) ? r.tower.alertsReadAt : a),
    null,
  );

  const link = (over: Record<string, string>) => {
    const all = { tab, customer: clients.length ? (client?.id ?? "") : "", search, severity: severity ?? "", status: status ?? "", show, ...over };
    return `/tower/safety?${new URLSearchParams(Object.entries(all).filter(([, v]) => v))}`;
  };
  const go = (t: string) => link({ tab: t, severity: "", status: "", show: "" });
  const total = { alerts: alerts.total, risk: risk.length, cover: noCover.length, cases: cases.length }[tab];

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <div className="max-w-2xl">
        <h1 className="text-2xl font-semibold tracking-tight">Safety alerts</h1>
        <p className="text-muted-foreground text-sm">
          Driving alerts of the last {SCORE_DAYS} days. Alerts belong to vehicles; no driver names are shown or stored.
        </p>
      </div>
      <PausedNote fn="tower-read" />
      <Freshness live={towerIsLive()} at={newest} />
      <Pills
        label="Client"
        items={clients.map((c) => ({ label: c.shortName ?? c.name, href: link({ customer: c.id }), on: client?.id === c.id }))}
      />
      <BotPanel bot="safety" />
      <Counters
        items={[
          {
            label: "High, not reviewed",
            value: highNew.total,
            hint: "Review these first",
            href: link({ tab: "alerts", severity: "HIGH", status: "NEW" }),
            tone: RED,
          },
          { label: "Vehicles with alerts", value: risk.length, hint: "Without false alerts", href: go("risk") },
          { label: "No safety cover", value: noCover.length, hint: "Cannot be judged", href: go("cover"), tone: AMBER },
          { label: "Open follow-ups", value: cases.filter((c) => !c.closedAt).length, hint: "One per vehicle", href: go("cases") },
        ]}
      />
      <ScreenWidgets counters={false} />
      <Tabs
        label="Safety lists"
        current={tab}
        tabs={[
          { key: "alerts", label: "Safety alerts", href: go("alerts") },
          { key: "risk", label: "Vehicles at risk", count: risk.length, href: go("risk") },
          { key: "cover", label: "No safety cover", count: noCover.length, href: go("cover") },
          { key: "cases", label: "Follow-ups", href: go("cases") },
        ]}
      />
      {tab === "alerts" && (
        <div className="flex flex-wrap gap-x-6 gap-y-2">
          <Pills
            label="Severity"
            items={[
              { label: "Every severity", href: link({ severity: "" }), on: !severity },
              ...SEVERITIES.map((s) => ({ label: SEVERITY[s].label, href: link({ severity: s }), on: severity === s })),
            ]}
          />
          <Pills
            label="Status"
            items={[
              { label: "Every status", href: link({ status: "" }), on: !status },
              ...Object.entries(STATUSES).map(([k, label]) => ({ label, href: link({ status: k }), on: status === k })),
            ]}
          />
        </div>
      )}
      {tab === "risk" && (
        <Pills
          label="Which vehicles"
          items={[
            { label: "All with alerts", href: link({ show: "" }), on: !show },
            { label: `Over ${NOISY_DAY} serious alerts a day`, href: link({ show: "noisy" }), on: show === "noisy" },
            { label: `Over ${DRIVER_DAY} drowsy or phone alerts a day`, href: link({ show: "driver" }), on: show === "driver" },
          ]}
        />
      )}
      {tab === "risk" && (
        <p className="text-muted-foreground text-sm">
          A high alert gives {SEVERITY.HIGH.points} points, medium {SEVERITY.MEDIUM.points}, low {SEVERITY.LOW.points}. These are total points, so a
          vehicle that drives more can have more. A score for each 1,000 km needs the distance driven, which FSM does not receive yet.
        </p>
      )}
      {tab === "cover" && (
        <p className="text-muted-foreground text-sm">
          These vehicles are offline, not alerting, not in DriveSense or have a blocked camera. No alerts does not mean they are driven safely.
        </p>
      )}

      <Card className="overflow-hidden p-0">
        <Table>
          {tab === "alerts" && (
            <>
              <Head cells={["Vehicle", "Alert", "Time", "Status", edit ? "Review" : ""]} />
              <TableBody>
                {alerts.rows.length === 0 && <Empty cols={5} text="No alerts match." />}
                {alerts.rows.map((a) => {
                  const t = SAFETY_TYPES[a.type];
                  return (
                    <TableRow key={a.id}>
                      <VehicleCell v={a.vehicle} />
                      <TableCell>
                        <p className="mb-1">{t.label}</p>
                        <Badge variant="outline" className={SEV_TONE[t.severity]} {...explain("severity", t.severity)}>
                          {SEVERITY[t.severity].label}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <p>{time(a.at)}</p>
                        {a.location && <p className="text-muted-foreground max-w-60 text-xs whitespace-normal">{a.location}</p>}
                      </TableCell>
                      <TableCell>
                        <p>{STATUSES[a.status] ?? a.status}</p>
                        {a.reviewedByName && <p className="text-muted-foreground text-xs">{a.reviewedByName}</p>}
                      </TableCell>
                      <TableCell>{edit && <ReviewButtons id={a.id} status={a.status} />}</TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </>
          )}
          {tab === "risk" && (
            <>
              <Head cells={["Vehicle", "Points", "Alerts", "Health", edit ? "Action" : ""]} />
              <TableBody>
                {risk.length === 0 && <Empty cols={5} text="No vehicle has driving alerts." />}
                {risk.slice(0, MAX_ROWS).map((v) => (
                  <TableRow key={v.id}>
                    <VehicleCell v={v} />
                    <TableCell className="font-semibold tabular-nums">{v.points}</TableCell>
                    <TableCell>
                      {v.alerts} ({v.high} high)
                    </TableCell>
                    <HealthCell v={v} />
                    <TableCell className="text-right">
                      {open.has(v.id) ? (
                        <span className="text-muted-foreground text-xs">Follow-up open</span>
                      ) : (
                        edit && <OpenCase vehicleId={v.id} plate={v.plate} />
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </>
          )}
          {tab === "cover" && (
            <>
              <Head cells={["Vehicle", "Why", "Last online", "Last alert"]} />
              <TableBody>
                {noCover.length === 0 && <Empty cols={4} text="No vehicle in this list." />}
                {noCover.slice(0, MAX_ROWS).map((v) => (
                  <TableRow key={v.id}>
                    <VehicleCell v={v} />
                    <HealthCell v={v} />
                    <TableCell>{v.tower?.lastSeenAt ? time(v.tower.lastSeenAt) : "Not known"}</TableCell>
                    <TableCell>{v.tower?.lastAlertAt ? time(v.tower.lastAlertAt) : "None seen"}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </>
          )}
          {tab === "cases" && (
            <>
              <Head cells={["Vehicle", "Stage", "Opened", "Note", edit ? "Action" : ""]} />
              <TableBody>
                {cases.length === 0 && <Empty cols={5} text="No follow-ups yet. Open one from Vehicles at risk." />}
                {cases.slice(0, MAX_ROWS).map((c) => (
                  <TableRow key={c.id}>
                    <VehicleCell v={c.vehicle} />
                    <TableCell>
                      <p>{CASE_STAGE_LABEL[c.stage] ?? c.stage}</p>
                      <p className="text-muted-foreground text-xs">
                        {[c.outcome && OUTCOME_LABEL[c.outcome], c.closedAt && time(c.closedAt), c.byName].filter(Boolean).join(" · ")}
                      </p>
                    </TableCell>
                    <TableCell>{time(c.openedAt)}</TableCell>
                    <TableCell className="max-w-72 break-words whitespace-normal">{c.note}</TableCell>
                    <TableCell>{edit && !c.closedAt && <CaseButtons id={c.id} stage={c.stage} plate={c.vehicle.plate} />}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </>
          )}
        </Table>
      </Card>
      <More total={total} />
    </div>
  );
}

function Head({ cells }: { cells: string[] }) {
  return (
    <TableHeader>
      <TableRow>
        {cells.map((c, i) => (
          <TableHead key={i} className={i === 4 ? "text-right" : ""}>
            {c}
          </TableHead>
        ))}
      </TableRow>
    </TableHeader>
  );
}

function HealthCell({ v }: { v: Pick<TowerVehicleRow, "state" | "blocked"> }) {
  return (
    <TableCell>
      <div className="flex flex-wrap gap-1">
        <Badge variant="outline" className={STATE[v.state][1]} {...explain("monitoring", v.state)}>
          {STATE[v.state][0]}
        </Badge>
        {v.blocked > 0 && (
          <Badge variant="outline" className={TONE.amber} {...explain("monitoring", "BLOCKED")}>
            Camera blocked
          </Badge>
        )}
      </div>
    </TableCell>
  );
}
