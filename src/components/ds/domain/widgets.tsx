import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { GlideTabs } from "@/components/glide-tabs";
import { CounterLink } from "@/components/domain/counter-link";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { plain } from "@/lib/ds/labels";
import { explain, type ExplainKind } from "@/lib/explain";
import { cn } from "@/lib/ds/utils";

export type Tone = "" | "g" | "a" | "r";

const toneText: Record<Tone, string> = {
  "": "",
  g: "text-emerald-600 dark:text-emerald-400",
  a: "text-amber-600 dark:text-amber-400",
  r: "text-red-600 dark:text-red-400",
};

/** A number tile that opens the list behind it (old portal: kpi() with a drill target). */
export function Kpi({
  label,
  value,
  hint,
  how,
  href,
  tone = "",
}: {
  label: string;
  value: React.ReactNode;
  hint?: React.ReactNode;
  /** One plain line: what the number means and how it is counted. */
  how?: string;
  href?: string;
  tone?: Tone;
}) {
  const body = (
    <Card className={cn("ds-kpi h-full gap-2 py-4 transition-colors", href && "hover:bg-accent/50")}>
      <CardContent className="space-y-1 px-4">
        <p className="text-muted-foreground text-xs font-medium">{label}</p>
        <p className={cn("ds-num text-3xl font-semibold tabular-nums", toneText[tone])}>{value}</p>
        {hint && <p className="text-muted-foreground line-clamp-2 text-xs">{hint}</p>}
        {how && <p className="text-muted-foreground border-t pt-1 text-xs leading-snug">{how}</p>}
      </CardContent>
    </Card>
  );
  return href ? (
    <CounterLink href={href} className="block h-full rounded-xl">
      {body}
    </CounterLink>
  ) : (
    body
  );
}

export function Panel({
  title,
  extra,
  children,
  className,
}: {
  title: React.ReactNode;
  extra?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <Card className={cn("gap-3", className)}>
      <CardHeader className="flex flex-row items-baseline justify-between gap-2">
        <CardTitle className="text-base">{title}</CardTitle>
        {extra && <span className="text-muted-foreground text-sm">{extra}</span>}
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

/** Horizontal bars with counts; each row can open a filtered list (old portal: hbars()). */
export function HBars({ rows, href }: { rows: [string, number][]; href?: (label: string) => string | undefined }) {
  const max = Math.max(1, ...rows.map(([, n]) => n));
  if (!rows.length) return <p className="text-muted-foreground text-sm">Nothing to show.</p>;
  return (
    <ul className="space-y-2">
      {rows.map(([label, n]) => {
        const to = href?.(label);
        const inner = (
          <>
            <div className="flex justify-between gap-2 text-sm">
              <span className="truncate">{label}</span>
              <span className="tabular-nums">{n.toLocaleString()}</span>
            </div>
            <div className="bg-muted h-2 overflow-hidden rounded">
              <div className="bg-primary reveal-x h-full rounded" style={{ width: `${(n / max) * 100}%` }} />
            </div>
          </>
        );
        return (
          <li key={label}>
            {to ? (
              <Link href={to} className="hover:bg-accent/50 -mx-1 block space-y-1 rounded px-1 py-0.5">
                {inner}
              </Link>
            ) : (
              <div className="space-y-1">{inner}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** Green / amber / red share of the active fleet (old portal: ragStack()). */
export function RagStack({ g, a, r, href }: { g: number; a: number; r: number; href?: string }) {
  const total = Math.max(1, g + a + r);
  // Each part opens its own vehicles, so the number clicked is the number listed.
  const to = (rag: string) => (href ? `${href}${href.includes("?") ? "&" : "?"}rag=${rag}` : undefined);
  const seg = (n: number, cls: string, label: string, rag: string) => {
    if (n <= 0) return null;
    const props = {
      className: cn("flex items-center justify-center text-xs font-medium text-white", cls),
      style: { width: `${(n / total) * 100}%` },
      title: `${label}: ${n}`,
    };
    const link = to(rag);
    return link ? (
      <Link href={link} {...props}>
        {n}
      </Link>
    ) : (
      <div {...props}>{n}</div>
    );
  };
  const legend = (label: string, n: number, rag: string) => {
    const link = to(rag);
    return link ? (
      <Link href={link} className="hover:underline" {...explain("service", rag)}>
        ● {label} {n}
      </Link>
    ) : (
      <span {...explain("service", rag)}>
        ● {label} {n}
      </span>
    );
  };
  return (
    <div className="space-y-2">
      <div className="flex h-7 overflow-hidden rounded-md">
        {seg(g, "bg-emerald-600", "Serviced", "g")}
        {seg(a, "bg-amber-500", "To do", "a")}
        {seg(r, "bg-red-600", "Missed", "r")}
      </div>
      <div className="text-muted-foreground flex gap-4 text-xs">
        {legend("Serviced", g, "g")}
        {legend("To do", a, "a")}
        {legend("Missed", r, "r")}
      </div>
    </div>
  );
}

export const RAG_BADGE: Record<string, { label: string; full: string; className: string }> = {
  g: { label: "Serviced", full: "Serviced", className: "bg-emerald-600/15 text-emerald-700 dark:text-emerald-300" },
  a: { label: "To do", full: "Service due", className: "bg-amber-500/15 text-amber-700 dark:text-amber-300" },
  r: { label: "Missed", full: "Service missed", className: "bg-red-600/15 text-red-700 dark:text-red-300" },
};

/** The client under a plate or serial number, only while looking at all clients. */
export function ClientName({ of }: { of: { client?: string } | undefined }) {
  return of?.client ? <div className="text-muted-foreground text-xs">{of.client}</div> : null;
}

/** `full` names the service in the label, for places without a "Service" column above it. */
export function RagBadge({ rag, full, more }: { rag: string; full?: boolean; more?: string }) {
  const b = RAG_BADGE[rag];
  if (!b) return <span className="text-muted-foreground text-xs">—</span>;
  return (
    <Badge className={cn("border-0", b.className)} tabIndex={full ? 0 : undefined} {...explain("service", rag, more)}>
      {full ? b.full : b.label}
    </Badge>
  );
}

const STATUS_CLASS: Record<string, string> = {
  Active: "bg-emerald-600/15 text-emerald-700 dark:text-emerald-300",
  "Pending Installation": "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  Removed: "bg-muted text-muted-foreground",
  "Not in register": "bg-red-600/15 text-red-700 dark:text-red-300",
  Submitted: "bg-emerald-600/15 text-emerald-700 dark:text-emerald-300",
  Draft: "bg-muted text-muted-foreground",
  Scheduled: "bg-sky-600/15 text-sky-700 dark:text-sky-300",
  "In progress": "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  Open: "bg-red-600/15 text-red-700 dark:text-red-300",
  Closed: "bg-muted text-muted-foreground",
  Installed: "bg-emerald-600/15 text-emerald-700 dark:text-emerald-300",
  Available: "bg-sky-600/15 text-sky-700 dark:text-sky-300",
};

/** `of` says what the status belongs to, so the label can explain itself ("Active" vehicle or "Active" client). */
export function StatusBadge({ status, of }: { status: string | null | undefined; of?: ExplainKind }) {
  if (!status) return <span className="text-muted-foreground text-xs">—</span>;
  return (
    <Badge className={cn("border-0", STATUS_CLASS[status] ?? "bg-muted text-foreground")} {...explain(of, status)}>
      {plain(status)}
    </Badge>
  );
}

/** Tabs as links (?tab=…), so every tab has its own URL, like the old portal's hash routes. */
export function LinkTabs({
  tabs,
  current,
  hrefFor,
}: {
  tabs: { key: string; label: string; count?: number }[];
  current: string;
  hrefFor: (key: string) => string;
}) {
  return (
    <GlideTabs role="navigation" className="flex flex-wrap gap-1 border-b" aria-label="Sections">
      {tabs.map((t) => (
        <Link
          key={t.key}
          href={hrefFor(t.key)}
          aria-current={t.key === current ? "page" : undefined}
          className={cn(
            "-mb-px border-b-2 px-3 py-2 text-sm",
            t.key === current
              ? "border-primary font-medium"
              : "text-muted-foreground hover:text-foreground border-transparent",
          )}
        >
          {t.label}
          {t.count != null && <span className="text-muted-foreground ml-1.5 text-xs tabular-nums">{t.count}</span>}
        </Link>
      ))}
    </GlideTabs>
  );
}

export function PageHeader({
  eyebrow,
  title,
  note,
  actions,
}: {
  eyebrow?: string;
  title: string;
  /** One plain line under the title: what this page shows. */
  note?: string;
  actions?: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        {eyebrow && <p className="text-muted-foreground text-xs font-medium tracking-wide uppercase">{eyebrow}</p>}
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        {note && <p className="text-muted-foreground mt-0.5 max-w-2xl text-sm">{note}</p>}
      </div>
      {actions && <div className="flex gap-2">{actions}</div>}
    </div>
  );
}

/** Build a URL from a path and params, dropping empty values. */
export function urlWith(path: string, params: Record<string, string | undefined | null>) {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v) q.set(k, v);
  const s = q.toString();
  return s ? `${path}?${s}` : path;
}
