import Link from "next/link";
import { MAX_ROWS, Pills, TONE } from "../tower-bits";
import { OpenCase } from "../tower-controls";
import { Kpi, Panel } from "@/components/ds/domain/widgets";
import { ChartPanel } from "@/components/overview/dash-parts";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  KIND_KEYS, KINDS, per30, PRIORITIES, SIGNAL_KEYS, SIGNALS, tamperBand,
  type Band, type GroupBy, type Kind, type MonthTrend, type Trend, type TrendView, type VehicleTrend,
} from "@/modules/tower";

/** The tabs of the trend analysis. */
export type Section = {
  v: TrendView;
  by: GroupBy;
  band?: Band;
  kind?: Kind;
  link: (over: Record<string, string>) => string;
  go: (tab: string, over?: Record<string, string>) => string;
  edit: boolean;
  /** Whether this vehicle matches the search. */
  found: (v: { id: string; plate: string }) => boolean;
};

const r1 = (n: number) => Math.round(n * 10) / 10;
const f1 = (n: number) => r1(n).toLocaleString();
const pct = (n: number, of: number) => (of ? `${Math.round((n / of) * 100)}%` : "0%");
const BAND_TONE: Record<Band, string> = { Risky: TONE.red, Moderate: TONE.amber, Compliant: TONE.green };
const TREND_TONE: Record<Trend, string> = { Improving: TONE.green, Worsening: TONE.red, Stable: TONE.grey };
const Tag = ({ tone, children }: { tone: string; children: React.ReactNode }) => (
  <Badge variant="outline" className={tone}>
    {children}
  </Badge>
);
const Score = ({ x }: { x: { score: number; band: Band } }) => (
  <span className="flex items-center gap-2">
    <b className="w-7 tabular-nums">{Math.round(x.score)}</b>
    <Tag tone={BAND_TONE[x.band]}>{x.band}</Tag>
  </span>
);
const TrendTag = ({ trend }: { trend: Trend | null }) =>
  trend ? <Tag tone={TREND_TONE[trend]}>{trend}</Tag> : <span className="text-muted-foreground text-xs">Under 3 months</span>;
const topOf = (k: Kind | null) => (k ? KINDS[k].label : "None");
const known = (ms: MonthTrend[]) => ms.filter((m) => m.days > 0);

function Vehicle({ x, s }: { x: VehicleTrend; s: Section }) {
  const a = s.v.about.get(x.id);
  return (
    <>
      <Link href={`/ds/fleet/${encodeURIComponent(a?.code ?? x.plate)}`} className="font-medium hover:underline">
        {x.plate}
      </Link>
      <p className="text-muted-foreground text-xs">{[a?.transporter, a?.fleet].filter(Boolean).join(", ") || "No transporter"}</p>
    </>
  );
}

type Row = { key: string; cells: React.ReactNode[] };
function List({ title, note, head, rows, empty }: { title?: string; note?: string; head: string[]; rows: Row[]; empty: string }) {
  return (
    <section className="space-y-2">
      {title && (
        <div>
          <h2 className="font-semibold">{title}</h2>
          {note && <p className="text-muted-foreground text-sm">{note}</p>}
        </div>
      )}
      <Card className="overflow-hidden p-0">
        <Table>
          <TableHeader>
            <TableRow>
              {head.map((h) => (
                <TableHead key={h}>{h}</TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 && (
              <TableRow>
                <TableCell colSpan={head.length} className="text-muted-foreground py-10 text-center whitespace-normal">
                  {empty}
                </TableCell>
              </TableRow>
            )}
            {rows.slice(0, MAX_ROWS).map((r) => (
              <TableRow key={r.key}>
                {r.cells.map((c, i) => (
                  <TableCell key={i} className="tabular-nums">
                    {c}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Card>
    </section>
  );
}

const Grid = ({ children }: { children: React.ReactNode }) => <div className="grid gap-3 md:grid-cols-2">{children}</div>;
const NOTHING = "No alert history for this period yet.";

function changeText(change: number | null) {
  if (change === null) return "No earlier period to compare";
  if (Math.abs(change) < 0.005) return "Same as the period before";
  return `${Math.round(Math.abs(change) * 100)}% ${change < 0 ? "less" : "more"} than the period before`;
}

export function Overview({ v, go, link }: Section) {
  const { t, change, follow } = v;
  if (!t.vehicles.length) return <p className="text-muted-foreground rounded-lg border p-6 text-sm">{NOTHING}</p>;
  const months = known(t.months);
  const share = (b: Band, tone: "g" | "a" | "r") => ({ label: b, value: t.bands[b], tone, href: go("vehicles", { band: b }) });
  const groups = t.groups.filter((g) => g.vehicles >= 3).sort((a, b) => b.rate - a.rate);
  return (
    <div className="space-y-4">
      <div className="num-strip">
        <Kpi label="Violations per vehicle a month" value={f1(t.rate)} hint={changeText(change)} tone={change === null || Math.abs(change) < 0.005 ? "" : change < 0 ? "g" : "r"} />
        <Kpi label="Violations" value={t.n.toLocaleString()} hint={`${t.clean.toLocaleString()} vehicles with none`} href={go("types")} />
        <Kpi label="Vehicles in service" value={t.vehicles.length.toLocaleString()} hint={`${pct(t.bands.Compliant, t.vehicles.length)} compliant`} href={go("vehicles")} />
        <Kpi label="Follow-ups opened" value={follow.opened.toLocaleString()} hint={`${follow.open.toLocaleString()} still open`} href="/tower/safety?tab=cases" />
      </div>
      {v.findings.length > 0 && (
        <section className="space-y-2">
          <h2 className="font-semibold">Key findings</h2>
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {v.findings.map((f) => (
              <li key={f.title}>
                <Link href={go(f.tab, f.kind ? { kind: f.kind } : {})} className="bg-card hover:border-primary/60 block h-full rounded-lg border px-4 py-3 transition-colors">
                  <p className="text-muted-foreground text-xs">{f.title}</p>
                  <p className={`text-lg font-semibold break-words ${f.good === null ? "" : f.good ? "text-emerald-600 dark:text-emerald-400" : "text-red-600 dark:text-red-400"}`}>{f.big}</p>
                  <p className="text-muted-foreground text-sm">{f.text}</p>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
      <Grid>
        <ChartPanel chart={{ kind: "columns", title: "Violations per vehicle, by month", rows: months.map((m) => ({ label: m.label, value: r1(m.rate) })) }} />
        <ChartPanel chart={{ kind: "share", title: "Vehicles by score", parts: [share("Compliant", "g"), share("Moderate", "a"), share("Risky", "r")] }} />
        <ChartPanel
          chart={{
            kind: "bars",
            title: "By type, per vehicle a month",
            rows: KIND_KEYS.map((k) => ({ label: KINDS[k].label, value: r1(per30(t.counts[k] ?? 0, t.days)), href: go("types", { kind: k }) })).sort((a, b) => b.value - a.value),
          }}
        />
        <ChartPanel
          chart={{
            kind: "bars",
            title: "Highest per vehicle a month (3 vehicles or more)",
            rows: groups.slice(0, 8).map((g) => ({ label: g.name, value: r1(g.rate), href: link({ tab: "vehicles", group: g.name, band: "", kind: "" }) })),
          }}
        />
      </Grid>
    </div>
  );
}

export function Priority(s: Section) {
  const { v, edit, found } = s;
  const act = (x: VehicleTrend) =>
    v.open.has(x.id) ? <span className="text-muted-foreground text-xs">Follow-up open</span> : edit ? <OpenCase vehicleId={x.id} plate={x.plate} /> : null;
  return (
    <div className="space-y-6">
      <div className="num-strip">
        {PRIORITIES.map((p) => (
          <Kpi
            key={p.key}
            label={p.key}
            value={v.priority.filter((x) => x.priority === p.key).length.toLocaleString()}
            hint={p.todo}
            tone={p.key === "Critical" ? "r" : p.key === "High risk" ? "a" : ""}
          />
        ))}
        <Kpi label="Alerts reviewed" value={(v.follow.valid + v.follow.wrong).toLocaleString()} hint={`${v.follow.wrong.toLocaleString()} were false`} href="/tower/safety" />
      </div>
      <List
        title="Who needs action first"
        note="Critical: risky with a golden rule broken in the last 30 days, or a camera marked as tampered."
        head={["Vehicle", "Priority", "Score", "Golden rules, 30 days", "Main type", "Action"]}
        empty="No vehicle needs action."
        rows={v.priority.filter(found).map((x) => ({
          key: x.id,
          cells: [
            <Vehicle key="v" x={x} s={s} />,
            <Tag key="p" tone={x.priority === "Critical" ? TONE.red : x.priority === "High risk" ? TONE.amber : TONE.grey}>
              {x.priority}
            </Tag>,
            <Score key="s" x={x} />,
            x.recent.toLocaleString(),
            topOf(x.top),
            act(x),
          ],
        }))}
      />
      <List
        title="Repeat offenders"
        note="Golden rules broken twice a month or more, in three months or more."
        head={["Vehicle", "Review", "Golden rules a month", "Months", "Score", "Action"]}
        empty="No repeat offenders in this period."
        rows={v.repeat.filter(found).map((x) => ({
          key: x.id,
          cells: [
            <Vehicle key="v" x={x} s={s} />,
            <Tag key="r" tone={x.review === "Blacklist review" ? TONE.red : TONE.amber}>
              {x.review}
            </Tag>,
            f1(x.goldenRate),
            x.months,
            <Score key="s" x={x} />,
            act(x),
          ],
        }))}
      />
      <List
        title="Vehicles to thank"
        note="A month or more in service with no or almost no violations."
        head={["Vehicle", "Violations", "Days in service", "Score"]}
        empty="No vehicle yet."
        rows={v.reward.filter(found).map((x) => ({ key: x.id, cells: [<Vehicle key="v" x={x} s={s} />, x.n, x.days, <Score key="s" x={x} />] }))}
      />
    </div>
  );
}

export function Vehicles(s: Section) {
  const { v, band, link, found } = s;
  const rows = v.t.vehicles
    .filter((x) => found(x) && (!band || x.band === band))
    .sort((a, b) => (band === "Compliant" ? a.score - b.score : b.score - a.score) || a.plate.localeCompare(b.plate));
  return (
    <div className="space-y-3">
      <Pills
        label="Score"
        items={[
          { label: "All", href: link({ band: "" }), on: !band },
          ...(["Risky", "Moderate", "Compliant"] as Band[]).map((b) => ({ label: `${b} ${v.t.bands[b].toLocaleString()}`, href: link({ band: b }), on: band === b })),
        ]}
      />
      <List
        head={["Vehicle", "Score", "Violations", "Per month", "Golden rules", "Main type", "Trend", "Days in service"]}
        empty={NOTHING}
        rows={rows.map((x) => ({
          key: x.id,
          cells: [<Vehicle key="v" x={x} s={s} />, <Score key="s" x={x} />, x.n.toLocaleString(), f1(x.rate), x.golden.toLocaleString(), topOf(x.top), <TrendTag key="t" trend={x.trend} />, x.days],
        }))}
      />
    </div>
  );
}

export function Groups({ v, by, link }: Section) {
  const word = by === "fleet" ? "Fleet" : "Transporter";
  const order = [...v.t.groups].sort((a, b) => Number(b.vehicles >= 3) - Number(a.vehicles >= 3) || b.score - a.score || a.name.localeCompare(b.name));
  return (
    <List
      title={`${word}s, highest score first`}
      note="Those with fewer than 3 vehicles come last: one vehicle decides their score."
      head={[word, "Score", "Vehicles", "Compliant", "Violations", "Per vehicle a month", "Main type", "Trend"]}
      empty={NOTHING}
      rows={order.map((g) => ({
        key: g.name,
        cells: [
          <Link key="n" href={link({ tab: "vehicles", group: g.name, band: "", kind: "" })} className="font-medium hover:underline">
            {g.name}
          </Link>,
          <Score key="s" x={g} />,
          g.vehicles.toLocaleString(),
          pct(g.compliant, g.vehicles),
          g.n.toLocaleString(),
          f1(g.rate),
          topOf(g.top),
          <TrendTag key="t" trend={g.trend} />,
        ],
      }))}
    />
  );
}

const hourText = (i: number) => `${String(i).padStart(2, "0")}:00`;
const peakOf = (h: number[] | undefined) => (h?.some((n) => n > 0) ? hourText(h.indexOf(Math.max(...h))) : "None");

export function Types({ v, kind, link }: Section) {
  const { t } = v;
  const count = (k: Kind) => t.counts[k] ?? 0;
  const k = kind ?? KIND_KEYS.reduce((a, b) => (count(b) > count(a) ? b : a));
  const having = t.vehicles.filter((x) => (x.counts[k] ?? 0) > 0);
  const perGroup = new Map<string, { n: number; days: number }>();
  for (const x of t.vehicles) {
    const g = perGroup.get(x.group) ?? { n: 0, days: 0 };
    perGroup.set(x.group, { n: g.n + (x.counts[k] ?? 0), days: g.days + x.days });
  }
  const never = KIND_KEYS.filter((x) => !count(x));
  return (
    <div className="space-y-4">
      <Pills label="Alert type" items={KIND_KEYS.map((x) => ({ label: KINDS[x].label, href: link({ kind: x }), on: k === x }))} />
      <div className="num-strip">
        <Kpi label={KINDS[k].label} value={count(k).toLocaleString()} hint={`${pct(count(k), t.n)} of all violations`} />
        <Kpi label="Per vehicle a month" value={f1(per30(count(k), t.days))} hint={`${KINDS[k].points} ${KINDS[k].points === 1 ? "point" : "points"} each${KINDS[k].golden ? ", golden rule" : ""}`} />
        <Kpi label="Vehicles involved" value={having.length.toLocaleString()} hint={`Of ${t.vehicles.length.toLocaleString()}`} />
        <Kpi label="Busiest hour" value={peakOf(v.hours[k])} hint="Pakistan time" />
      </div>
      <Grid>
        <ChartPanel chart={{ kind: "columns", title: "Per vehicle, by month", rows: known(t.months).map((m) => ({ label: m.label, value: r1(m.perKindRate[k] ?? 0) })) }} />
        <ChartPanel chart={{ kind: "columns", title: "By hour of the day", rows: (v.hours[k] ?? []).map((value, i) => ({ label: hourText(i), value })) }} />
        <ChartPanel
          chart={{
            kind: "bars",
            title: "Highest per vehicle a month",
            rows: [...perGroup]
              .map(([label, g]) => ({ label, value: r1(per30(g.n, g.days)), href: link({ group: label }) }))
              .sort((a, b) => b.value - a.value)
              .slice(0, 8),
          }}
        />
        <ChartPanel
          chart={{
            kind: "bars",
            title: "Vehicles with the most",
            rows: [...having]
              .sort((a, b) => b.counts[k]! - a.counts[k]!)
              .slice(0, 10)
              .map((x) => ({ label: x.plate, value: x.counts[k]!, href: `/ds/fleet/${encodeURIComponent(v.about.get(x.id)?.code ?? x.plate)}` })),
          }}
        />
      </Grid>
      <List
        title="All types side by side"
        note={
          never.length && t.n
            ? `No alert came in for ${never.map((x) => KINDS[x].label.toLowerCase()).join(", ")}. That can also mean DriveSense does not send this type for these vehicles.`
            : undefined
        }
        head={["Type", "Points", "Alerts", "Share", "Per vehicle a month", "Vehicles", "Busiest hour"]}
        empty={NOTHING}
        rows={KIND_KEYS.map((x) => ({
          key: x,
          cells: [
            <Link key="l" href={link({ kind: x })} className="font-medium hover:underline">
              {KINDS[x].label}
            </Link>,
            KINDS[x].points,
            count(x).toLocaleString(),
            pct(count(x), t.n),
            f1(per30(count(x), t.days)),
            t.vehicles.filter((y) => (y.counts[x] ?? 0) > 0).length.toLocaleString(),
            peakOf(v.hours[x]),
          ],
        }))}
      />
    </div>
  );
}

const TAMPER_TONE = { Low: TONE.grey, Watch: TONE.amber, High: TONE.red };

export function Tampering(s: Section) {
  const { v, found, link, by } = s;
  const { t } = v;
  const total = (x: VehicleTrend) => SIGNAL_KEYS.reduce((n, k) => n + (x.counts[k] ?? 0), 0);
  const rows = t.vehicles.filter((x) => found(x) && x.tamperPoints > 0).sort((a, b) => b.tamperScore - a.tamperScore);
  const groups = t.groups.filter((g) => g.signals > 0).sort((a, b) => b.signals / b.days - a.signals / a.days);
  const hint = (k: (typeof SIGNAL_KEYS)[number]) => {
    const n = t.vehicles.filter((x) => (x.counts[k] ?? 0) > 0).length;
    return `${n.toLocaleString()} vehicles, ${SIGNALS[k].points} ${SIGNALS[k].points === 1 ? "point" : "points"} each`;
  };
  return (
    <div className="space-y-4">
      <div className="num-strip">
        {SIGNAL_KEYS.map((k) => (
          <Kpi key={k} label={SIGNALS[k].label} value={(t.counts[k] ?? 0).toLocaleString()} hint={hint(k)} />
        ))}
        <Kpi label="High score" value={t.vehicles.filter((x) => tamperBand(x.tamperScore) === "High").length.toLocaleString()} hint="Vehicles to inspect" tone="r" />
      </div>
      <div className="grid gap-3 xl:grid-cols-3">
        {SIGNAL_KEYS.map((k) => (
          <ChartPanel key={k} chart={{ kind: "columns", title: `${SIGNALS[k].label}, per vehicle`, rows: known(t.months).map((m) => ({ label: m.label, value: r1(m.perKindRate[k] ?? 0) })) }} />
        ))}
      </div>
      <List
        title="Vehicles with the most signs"
        note="A sign is no proof: a camera can also be dirty or loose. Check the pictures first."
        head={["Vehicle", "Score", ...SIGNAL_KEYS.map((k) => SIGNALS[k].label), "Per month"]}
        empty="No signs of tampering in this period."
        rows={rows.map((x) => ({
          key: x.id,
          cells: [
            <Vehicle key="v" x={x} s={s} />,
            <span key="s" className="flex items-center gap-2">
              <b className="w-7">{Math.round(x.tamperScore)}</b>
              <Tag tone={TAMPER_TONE[tamperBand(x.tamperScore)]}>{tamperBand(x.tamperScore)}</Tag>
            </span>,
            ...SIGNAL_KEYS.map((k) => (x.counts[k] ?? 0).toLocaleString()),
            f1(per30(total(x), x.days)),
          ],
        }))}
      />
      {groups.length > 0 && (
        <Panel title={`Tampered, misaligned or absent, by ${by}`}>
          <ul className="divide-y text-sm">
            {groups.slice(0, 10).map((g) => (
              <li key={g.name} className="flex flex-wrap justify-between gap-2 py-2">
                <Link href={link({ group: g.name })} className="hover:underline">
                  {g.name}
                </Link>
                <span className="text-muted-foreground tabular-nums">
                  {f1(per30(g.signals, g.days))} per vehicle a month, {g.signalVehicles} of {g.vehicles} vehicles
                </span>
              </li>
            ))}
          </ul>
        </Panel>
      )}
    </div>
  );
}
