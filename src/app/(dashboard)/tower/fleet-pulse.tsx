import Link from "next/link";
import { CounterLink } from "@/components/domain/counter-link";
import { cn } from "@/lib/utils";
import { inHealthTab, OFFLINE_AGES, offlineAge, TOWER_HOURS, type HealthState, type HealthTab, type TowerVehicleRow } from "@/modules/tower";

/** The states that say whether a vehicle is online, best first. The others are counted apart: nothing is known of them. */
const PARTS: { state: HealthState; label: string; hint: string; tab: HealthTab; color: string }[] = [
  { state: "WORKING", label: "Working", hint: "Online and sending alerts", tab: "working", color: "bg-emerald-500" },
  { state: "SILENT", label: "Not alerting", hint: "Online, but no alerts", tab: "silent", color: "bg-amber-400" },
  { state: "OFFLINE", label: "Offline", hint: `No signal for ${TOWER_HOURS} hours`, tab: "offline", color: "bg-red-500" },
];
const ASIDE: { tab: HealthTab; label: string }[] = [
  { tab: "camera", label: "Camera blocked" },
  { tab: "fault", label: "Device fault" },
  { tab: "missing", label: "Not in DriveSense" },
  { tab: "waiting", label: "Not read yet" },
  { tab: "out", label: "Out of use" },
];
const MAX_FLEETS = 6;
const ROW = "hover:bg-accent/60 -mx-2 block rounded-lg px-2 py-2 transition-colors";

const countOf = (rows: TowerVehicleRow[], s: HealthState) => rows.filter((r) => r.state === s).length;
/** 99.6 is shown as 99, never as 100, while a vehicle is offline. */
const onlineOf = (rows: TowerVehicleRow[]) => {
  const off = countOf(rows, "OFFLINE");
  const on = countOf(rows, "WORKING") + countOf(rows, "SILENT");
  return { on, off, known: on + off, share: on + off ? `${Math.floor((on / (on + off)) * 100)}%` : "No data" };
};

/** The three states as one bar; the numbers always stand next to it. */
function StateBar({ rows, className }: { rows: TowerVehicleRow[]; className: string }) {
  return (
    <span className={cn("bg-muted flex gap-0.5 overflow-hidden rounded", className)} aria-hidden>
      {PARTS.map((p) => {
        const n = countOf(rows, p.state);
        return n > 0 && <span key={p.state} title={`${p.label}: ${n.toLocaleString()}`} className={cn("min-w-1", p.color)} style={{ flex: `${n} 0 0` }} />;
      })}
    </span>
  );
}

/**
 * One client's fleet at a glance: how much of it is online, how long the offline vehicles have been away (each group is
 * a different job), and which fleets they are in. Every number opens its own list.
 */
export function FleetPulse({ rows, client, age, link }: {
  rows: TowerVehicleRow[];
  client: string;
  /** The offline group whose list is open. */
  age: string;
  link: (over: Record<string, string>) => string;
}) {
  if (rows.length === 0) return null;
  const all = onlineOf(rows);
  const offline = rows.filter((r) => r.state === "OFFLINE");
  const ages = OFFLINE_AGES.map((a) => ({ ...a, n: offline.filter((r) => offlineAge(r.tower) === a.key).length }));
  const longest = Math.max(1, ...ages.map((a) => a.n));
  const aside = ASIDE.map((a) => ({ ...a, n: rows.filter((r) => inHealthTab(r, a.tab)).length })).filter((a) => a.n > 0);
  const byFleet = new Map<string, TowerVehicleRow[]>();
  for (const r of rows) byFleet.set(r.fleet ?? "", [...(byFleet.get(r.fleet ?? "") ?? []), r]);
  const fleets = [...byFleet].map(([name, own]) => ({ name, own, ...onlineOf(own) })).sort((a, b) => b.off - a.off || b.known - a.known);

  return (
    <section aria-label="Fleet at a glance" className="tower-panel bg-card divide-y rounded-xl border">
      <div className="space-y-4 p-5">
        <div className="flex flex-wrap items-baseline gap-x-3">
          <p className="ds-num text-4xl font-semibold">{all.share}</p>
          <p className="font-medium">of {client} is online</p>
          <p className="text-muted-foreground text-sm">
            {all.on.toLocaleString()} of {all.known.toLocaleString()} vehicles
          </p>
        </div>
        <StateBar rows={rows} className="h-4" />
        <div className="grid gap-2 sm:grid-cols-3">
          {PARTS.map((p) => (
            <CounterLink key={p.state} href={link({ tab: p.tab, age: "" })} className={cn(ROW, "flex items-start gap-2.5 py-1.5")}>
              <span className={cn("mt-2 size-2.5 shrink-0 rounded-full", p.color)} aria-hidden />
              <span>
                <span className="ds-num text-xl font-semibold tabular-nums">{countOf(rows, p.state).toLocaleString()}</span>
                <span className="ml-2 text-sm font-medium">{p.label}</span>
                <span className="text-muted-foreground block text-xs">{p.hint}</span>
              </span>
            </CounterLink>
          ))}
        </div>
        {aside.length > 0 && (
          <p className="text-muted-foreground flex flex-wrap gap-1 text-sm">
            {aside.map((a) => (
              <CounterLink key={a.tab} href={link({ tab: a.tab, age: "" })} className="hover:text-foreground hover:bg-accent rounded-full px-2.5 py-1">
                {a.label} <b className="text-foreground tabular-nums">{a.n.toLocaleString()}</b>
              </CounterLink>
            ))}
          </p>
        )}
      </div>

      <div className="grid divide-y lg:grid-cols-2 lg:divide-x lg:divide-y-0">
        <div className="p-5">
          <h2 className="text-sm font-semibold">How long they have been offline</h2>
          <ul className="mt-3 space-y-1">
            {ages.map((a) => (
              <li key={a.key}>
                <Link
                  href={link({ tab: "offline", age: age === a.key ? "" : a.key })}
                  aria-current={age === a.key ? "true" : undefined}
                  className={cn(ROW, age === a.key && "bg-accent")}
                >
                  <span className="flex items-baseline justify-between gap-3 text-sm">
                    <span>
                      <span className="mr-1.5 font-medium">{a.label}</span>
                      <span className="text-muted-foreground text-xs">{a.todo}</span>
                    </span>
                    <b className="tabular-nums">{a.n.toLocaleString()}</b>
                  </span>
                  <span className="bg-muted mt-1.5 block h-2 overflow-hidden rounded" aria-hidden>
                    <span className="block h-full rounded-r bg-red-500" style={{ width: `${(a.n / longest) * 100}%` }} />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
        <div className="p-5">
          <h2 className="text-sm font-semibold">
            By fleet <span className="text-muted-foreground ml-1 text-xs font-normal">Most offline first</span>
          </h2>
          <ul className="mt-3 space-y-1">
            {fleets.slice(0, MAX_FLEETS).map((f) => {
              const row = (
                <>
                  <span className="flex items-baseline justify-between gap-3 text-sm">
                    <span className="truncate font-medium">{f.name || "No fleet"}</span>
                    <span className="text-muted-foreground shrink-0 text-xs tabular-nums">
                      {f.off.toLocaleString()} of {f.known.toLocaleString()} offline
                      <b className="text-foreground ml-3 text-sm">{f.share}</b>
                    </span>
                  </span>
                  <StateBar rows={f.own} className="mt-1.5 h-2" />
                </>
              );
              return (
                <li key={f.name}>
                  {f.name ? (
                    <Link href={link({ tab: "offline", search: f.name, age: "" })} className={ROW}>
                      {row}
                    </Link>
                  ) : (
                    <div className="py-2">{row}</div>
                  )}
                </li>
              );
            })}
          </ul>
          {fleets.length > MAX_FLEETS && (
            <p className="text-muted-foreground mt-2 text-xs">
              {fleets.length - MAX_FLEETS} more fleets have {fleets.slice(MAX_FLEETS).reduce((n, f) => n + f.off, 0).toLocaleString()} offline together.
            </p>
          )}
        </div>
      </div>
    </section>
  );
}
