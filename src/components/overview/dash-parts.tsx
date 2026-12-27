import Link from "next/link";
import { HBars, Kpi, Panel } from "@/components/ds/domain/widgets";
import { cn } from "@/lib/utils";
import type { Chart, Counter, List, Tone } from "@/modules/overview/overview.types";

const FILL: Record<Tone, string> = {
  g: "bg-emerald-500",
  a: "bg-amber-400",
  r: "bg-red-500",
  "": "bg-slate-400 dark:bg-slate-500",
};

export function CounterGrid({ items }: { items: Counter[] }) {
  if (!items.length) return null;
  return (
    <div className={cn("grid grid-cols-2 gap-3", items.length > 4 ? "@xl:grid-cols-3 @5xl:grid-cols-[repeat(var(--counters),minmax(0,1fr))]" : "@2xl:grid-cols-[repeat(var(--counters),minmax(0,1fr))]")} style={{ "--counters": items.length > 6 ? 4 : items.length } as React.CSSProperties}>
      {items.map((c) => (
        <Kpi
          key={c.label}
          label={c.label}
          value={typeof c.value === "number" ? c.value.toLocaleString() : c.value.length > 5 ? <span className="text-xl break-words">{c.value}</span> : c.value}
          hint={c.hint}
          href={c.href}
          // A zero needs no colour: nothing is wrong and nothing is done.
          tone={c.value === 0 ? "" : c.tone}
        />
      ))}
    </div>
  );
}

export function ChartView({ chart }: { chart: Chart }) {
  if (chart.kind === "bars") {
    const link = new Map(chart.rows.map((r) => [r.label, r.href]));
    const rows = chart.rows.filter((r) => r.value > 0);
    return rows.length ? <HBars rows={rows.map((r) => [r.label, r.value])} href={(l) => link.get(l)} /> : <Nothing />;
  }
  return chart.kind === "columns" ? <Columns rows={chart.rows} /> : <Share parts={chart.parts} />;
}

export const ChartPanel = ({ chart }: { chart: Chart }) => (
  <Panel title={chart.title} className="h-full">
    <ChartView chart={chart} />
  </Panel>
);

const Nothing = () => <p className="text-muted-foreground text-sm">Nothing to show yet.</p>;

/** One column per day or month. Few columns carry their number; with many, only the highest does and the rest show it on hover. */
function Columns({ rows }: { rows: { label: string; value: number }[] }) {
  const max = Math.max(...rows.map((r) => r.value), 0);
  if (!max) return <Nothing />;
  const few = rows.length <= 7;
  const peak = rows.findIndex((r) => r.value === max);
  const named = (i: number) => few || i === 0 || i === rows.length - 1 || i === Math.floor((rows.length - 1) / 2);
  return (
    <div>
      <ul className="flex h-40 items-end gap-1 border-b pt-5">
        {rows.map((r, i) => (
          <li key={r.label} tabIndex={0} className="group relative flex h-full flex-1 items-end justify-center outline-none">
            <span className="sr-only">
              {r.label}: {r.value.toLocaleString()}
            </span>
            <div
              aria-hidden
              className="bg-primary relative w-full max-w-6 rounded-t opacity-90 group-hover:opacity-100"
              style={{ height: r.value ? `max(2px, ${(r.value / max) * 100}%)` : 0 }}
            >
              {(few || i === peak) && r.value > 0 && (
                <span className="absolute -top-5 left-1/2 -translate-x-1/2 text-xs tabular-nums group-hover:hidden group-focus:hidden">{r.value.toLocaleString()}</span>
              )}
            </div>
            <span
              aria-hidden
              className={cn(
                "bg-popover pointer-events-none absolute top-0 z-10 hidden rounded border px-2 py-0.5 text-xs whitespace-nowrap shadow group-hover:block group-focus:block",
                i < 2 ? "left-0" : i > rows.length - 3 && "right-0",
              )}
            >
              {r.label}: <b className="tabular-nums">{r.value.toLocaleString()}</b>
            </span>
          </li>
        ))}
      </ul>
      <div aria-hidden className="text-muted-foreground mt-1 flex gap-1 text-xs">
        {rows.map((r, i) => (
          <span key={r.label} className={cn("flex min-w-0 flex-1 whitespace-nowrap", !few && i === 0 ? "justify-start" : !few && i === rows.length - 1 ? "justify-end" : "justify-center")}>
            {named(i) ? r.label : ""}
          </span>
        ))}
      </div>
    </div>
  );
}

/** A whole divided by state. The colour never stands alone: each part is named with its number below. */
function Share({ parts }: { parts: { label: string; value: number; tone: Tone; href?: string }[] }) {
  const total = parts.reduce((s, p) => s + p.value, 0);
  if (!total) return <Nothing />;
  return (
    <div className="space-y-3">
      <div aria-hidden className="flex h-3 gap-0.5 overflow-hidden rounded">
        {parts.map((p) => p.value > 0 && <div key={p.label} title={`${p.label}: ${p.value.toLocaleString()}`} className={FILL[p.tone]} style={{ width: `${(p.value / total) * 100}%` }} />)}
      </div>
      <ul className="space-y-1.5 text-sm">
        {parts.map((p) => {
          const body = (
            <>
              <span aria-hidden className={cn("size-2.5 shrink-0 rounded-[2px]", FILL[p.tone])} />
              {p.label}
              <span className="ml-auto tabular-nums">{p.value.toLocaleString()}</span>
              <span className="text-muted-foreground w-10 text-right text-xs tabular-nums">{percent(p.value, total)}</span>
            </>
          );
          return (
            <li key={p.label}>
              {p.href ? (
                <Link href={p.href} className="hover:bg-accent/50 -mx-1 flex items-center gap-2 rounded px-1 py-0.5">
                  {body}
                </Link>
              ) : (
                <div className="flex items-center gap-2 py-0.5">{body}</div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

const percent = (n: number, total: number) => {
  const p = (n / total) * 100;
  return n && p < 1 ? "<1%" : `${p > 99 && n < total ? 99 : Math.round(p)}%`;
};

export function ListPanel({ list }: { list: List }) {
  return (
    <Panel
      className="h-full"
      title={list.title}
      extra={
        list.more && list.rows.length > 0 ? (
          <Link href={list.more} className="text-primary hover:underline">
            See all
          </Link>
        ) : undefined
      }
    >
      {list.rows.length === 0 ? (
        <p className="text-muted-foreground text-sm">{list.empty}</p>
      ) : (
        <ul className="divide-y">
          {list.rows.map((r, i) => {
            const body = (
              <>
                <span className="block truncate text-sm font-medium">{r.title}</span>
                <span className="text-muted-foreground block text-xs">{r.note}</span>
              </>
            );
            return (
              <li key={i}>
                {r.href ? (
                  <Link href={r.href} className="hover:bg-accent/50 -mx-1 block rounded px-1 py-2">
                    {body}
                  </Link>
                ) : (
                  <div className="py-2">{body}</div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}
