import Link from "next/link";
import { FileDown } from "lucide-react";
import { SearchInput } from "@/components/data-table/search-input";
import { Button } from "@/components/ui/button";
import { TableCell, TableRow } from "@/components/ui/table";
import { liveFunction, type LiveFunctionKey } from "@/lib/live-functions";
import { isPaused } from "@/lib/paused";
import type { HealthState } from "@/modules/tower";

export type SP = Promise<Record<string, string | string[] | undefined>>;
export const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");
export const MAX_ROWS = 300;

export const time = (d: Date) =>
  d.toLocaleString("en-GB", { timeZone: "Asia/Karachi", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
export const day = (d: Date) => d.toLocaleDateString("en-GB", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });

export const TONE = {
  red: "border-red-500/40 bg-red-500/10 text-red-700 dark:text-red-300",
  amber: "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300",
  green: "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  grey: "text-muted-foreground",
};
export const STATE: Record<HealthState, [string, string]> = {
  WORKING: ["Working", TONE.green],
  SILENT: ["Not alerting", TONE.amber],
  OFFLINE: ["Offline", TONE.red],
  NOT_FOUND: ["Not in DriveSense", TONE.grey],
  WAITING: ["Not read yet", TONE.grey],
  OUT: ["Out of use", TONE.grey],
};

/** The whole report as an Excel file: of the client on the screen, or of every client, each on its own sheets. */
export function ExportExcel({ report, params = {}, all }: { report: "health" | "shifts"; params?: Record<string, string>; all: boolean }) {
  const href = (more: Record<string, string>) => `/api/v1/tower/export?${new URLSearchParams(Object.entries({ report, ...params, ...more }).filter(([, v]) => v))}`;
  return (
    <div className="flex flex-wrap gap-2">
      <Button asChild size="sm" variant="outline">
        <a href={href({})} download title="Download the whole report of this client">
          <FileDown /> Export Excel
        </a>
      </Button>
      {all && (
        <Button asChild size="sm" variant="outline">
          <a href={href({ all: "1", customer: "" })} download title="Download the report of every client, each on its own sheets">
            <FileDown /> All clients
          </a>
        </Button>
      )}
    </div>
  );
}

type Counter = { label: string; value: number; hint: string; href: string; tone?: string };
export function Counters({ items }: { items: Counter[] }) {
  return (
    <div className="num-strip" aria-label="Counts">
      {items.map((c) => (
        <Link key={c.label} href={c.href} className="bg-card hover:border-primary/60 rounded-lg border px-4 py-3 transition-colors">
          <p className="text-muted-foreground text-xs">{c.label}</p>
          <p className={`ds-num text-2xl font-semibold tabular-nums ${c.value ? (c.tone ?? "") : ""}`}>{c.value.toLocaleString()}</p>
          <p className="text-muted-foreground text-xs">{c.hint}</p>
        </Link>
      ))}
    </div>
  );
}

type Tab = { key: string; label: string; count?: number; href: string };
export function Tabs({ label, current, tabs }: { label: string; current: string; tabs: Tab[] }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-2 border-b">
      <nav aria-label={label} className="flex max-w-full gap-1 overflow-x-auto overflow-y-hidden">
        {tabs.map((t) => (
          <Link
            key={t.key}
            href={t.href}
            aria-current={current === t.key ? "page" : undefined}
            className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium whitespace-nowrap transition-colors ${
              current === t.key ? "border-primary text-foreground" : "text-muted-foreground hover:text-foreground border-transparent"
            }`}
          >
            {t.label}
            {t.count !== undefined && <span className="text-muted-foreground ml-1.5 text-xs tabular-nums">{t.count.toLocaleString()}</span>}
          </Link>
        ))}
      </nav>
      <div className="pb-2">
        <SearchInput placeholder="Search vehicle or transporter" />
      </div>
    </div>
  );
}

/** Links to pick one choice of a filter. Hidden when there is nothing to choose. */
export function Pills({ label, items }: { label: string; items: { label: string; href: string; on: boolean }[] }) {
  if (items.length < 3) return null;
  return (
    <nav aria-label={label} className="flex flex-wrap gap-1.5">
      {items.map((i) => (
        <Link
          key={i.href}
          href={i.href}
          aria-current={i.on ? "true" : undefined}
          className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
            i.on ? "border-primary bg-primary/15 text-foreground" : "text-muted-foreground hover:text-foreground"
          }`}
        >
          {i.label}
        </Link>
      ))}
    </nav>
  );
}

/** Shown only while this function is paused in Settings. */
export async function PausedNote({ fn }: { fn: LiveFunctionKey }) {
  return (await isPaused(fn)) ? <Warning text={`${liveFunction(fn)!.name}: paused. An admin can start it again in Settings, Live functions.`} /> : null;
}

/** When the data was read, with a warning when the readings stopped. */
export function Freshness({ live, at }: { live: boolean; at: Date | null }) {
  if (!live) return <Warning text="DriveSense is not connected here, so nothing is read. Any vehicles shown with a state are samples or old readings." />;
  if (!at) return <Warning text="The first reading has not finished yet. It runs every hour." />;
  if (Date.now() - at.getTime() > 3 * 3_600_000)
    return <Warning text={`The last reading was ${time(at)}. Newer data is missing: tell the tech team.`} />;
  return <p className="text-muted-foreground text-xs">Last reading {time(at)}, every hour</p>;
}

function Warning({ text }: { text: string }) {
  return (
    <p role="status" className={`rounded-lg border px-3 py-2 text-sm ${TONE.amber}`}>
      {text}
    </p>
  );
}

export function Empty({ cols, text }: { cols: number; text: string }) {
  return (
    <TableRow>
      <TableCell colSpan={cols} className="text-muted-foreground py-10 text-center whitespace-normal">
        {text}
      </TableCell>
    </TableRow>
  );
}

type Vehicle = { code: string; plate: string; transporter: string | null; customer: { name: string; shortName: string | null } };
export function VehicleCell({ v }: { v: Vehicle }) {
  return (
    <TableCell>
      <Link href={`/ds/fleet/${encodeURIComponent(v.code)}`} className="font-medium hover:underline">
        {v.plate}
      </Link>
      <p className="text-muted-foreground text-xs">
        {v.customer.shortName ?? v.customer.name}
        {v.transporter ? ` · ${v.transporter}` : ""}
      </p>
    </TableCell>
  );
}

export function More({ total }: { total: number }) {
  if (total <= MAX_ROWS) return null;
  return (
    <p className="text-muted-foreground text-sm">
      Showing the first {MAX_ROWS} of {total.toLocaleString()}. Search to find the others.
    </p>
  );
}
