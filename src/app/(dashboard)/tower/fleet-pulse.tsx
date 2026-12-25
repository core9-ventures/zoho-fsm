import Link from "next/link";
import { STATE } from "./tower-bits";
import type { HealthState, TowerVehicleRow } from "@/modules/tower";

/** Worst first, so the vehicles that need work are together at the top left. */
const ORDER: HealthState[] = ["OFFLINE", "SILENT", "WORKING", "NOT_FOUND", "WAITING", "OUT"];
const CELL: Record<HealthState, string> = {
  OFFLINE: "bg-red-500",
  SILENT: "bg-amber-400",
  WORKING: "bg-emerald-500",
  NOT_FOUND: "bg-slate-400 dark:bg-slate-500",
  WAITING: "border border-slate-400 dark:border-slate-500",
  OUT: "bg-slate-400/25 border border-slate-400/60",
};
const TAB: Record<HealthState, string> = {
  OFFLINE: "offline",
  SILENT: "silent",
  WORKING: "online",
  NOT_FOUND: "missing",
  WAITING: "waiting",
  OUT: "out",
};
const MAX_CELLS = 1000;
const R = 52;
const ROUND = 2 * Math.PI * R;

/** The fleet at a glance: how much of it is online, and one square for each vehicle. */
export function FleetPulse({ rows, link }: { rows: TowerVehicleRow[]; link: (tab: string) => string }) {
  if (rows.length === 0) return null;
  const count = (s: HealthState) => rows.filter((r) => r.state === s).length;
  const online = count("WORKING") + count("SILENT");
  // Only vehicles with a known answer: out of use, not read and not in DriveSense say nothing about being online.
  const known = online + count("OFFLINE");
  const share = known ? online / known : 0;
  // 99.6 is shown as 99, never as 100, while a vehicle is offline.
  const pct = Math.floor(share * 100);
  const cells = [...rows].sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state));

  return (
    <section aria-label="Fleet at a glance" className="tower-panel bg-card flex flex-col gap-6 rounded-xl border p-5 md:flex-row md:items-center">
      <div className="flex shrink-0 flex-col items-center gap-2">
        <div className="relative size-36">
          <svg viewBox="0 0 120 120" className="size-full -rotate-90" aria-hidden>
            <defs>
              <linearGradient id="pulse-ring" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0" stopColor="var(--chart-2)" />
                <stop offset="1" stopColor="var(--chart-1)" />
              </linearGradient>
            </defs>
            <circle cx="60" cy="60" r={R} fill="none" stroke="var(--border)" strokeWidth="7" />
            {share > 0 && (
              <circle
                cx="60"
                cy="60"
                r={R}
                fill="none"
                stroke="url(#pulse-ring)"
                strokeWidth="7"
                strokeLinecap={share < 1 ? "round" : "butt"}
                strokeDasharray={`${share * ROUND} ${ROUND}`}
              />
            )}
          </svg>
          <div className="absolute inset-0 flex flex-col items-center justify-center">
            <p className="ds-num text-3xl font-semibold tabular-nums">{known ? `${pct}%` : "No data"}</p>
            <p className="text-muted-foreground text-xs">online</p>
          </div>
        </div>
        <p className="text-muted-foreground text-xs">
          {online.toLocaleString()} of {known.toLocaleString()} read
        </p>
      </div>
      <div className="min-w-0 flex-1 space-y-4">
        <div className="flex max-h-64 flex-wrap gap-1 overflow-y-auto p-0.5">
          {cells.slice(0, MAX_CELLS).map((v) => (
            <Link
              key={v.id}
              href={`/ds/fleet/${encodeURIComponent(v.code)}`}
              prefetch={false}
              tabIndex={-1}
              title={`${v.plate}: ${STATE[v.state][0]}`}
              aria-label={`${v.plate}: ${STATE[v.state][0]}`}
              className={`size-3.5 rounded-[3px] transition-transform hover:scale-150 ${CELL[v.state]}`}
            />
          ))}
        </div>
        <div className="flex flex-wrap gap-x-5 gap-y-1.5">
          {ORDER.filter((s) => count(s) > 0).map((s) => (
            <Link key={s} href={link(TAB[s])} className="flex items-center gap-2 text-sm hover:underline">
              <span className={`size-2.5 rounded-[2px] ${CELL[s]}`} aria-hidden />
              {STATE[s][0]}
              <span className="text-muted-foreground tabular-nums">{count(s).toLocaleString()}</span>
            </Link>
          ))}
        </div>
        <p className="text-muted-foreground text-xs">
          One square is one vehicle. Click it to open the vehicle.
          {rows.length > MAX_CELLS && ` The first ${MAX_CELLS.toLocaleString()} are drawn.`}
        </p>
      </div>
    </section>
  );
}
