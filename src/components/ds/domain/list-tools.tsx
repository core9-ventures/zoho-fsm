import Link from "next/link";
import { ArrowDown, ArrowUp } from "lucide-react";
import { TableHead } from "@/components/ui/table";
import { MOST_ROWS } from "@/lib/pagination";
import { cn } from "@/lib/ds/utils";

export type SP = Record<string, string | string[] | undefined>;

/** One string value of a search param. */
export const sp = (params: SP, key: string) => {
  const v = params[key];
  return (Array.isArray(v) ? v[0] : v) ?? "";
};

/** The current URL's params with some changed (empty = removed); page resets unless given. */
export function hrefWith(path: string, params: SP, changes: Record<string, string | null | undefined>) {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (typeof v === "string" && v) q.set(k, v);
  q.delete("page");
  for (const [k, v] of Object.entries(changes)) {
    if (v) q.set(k, v);
    else q.delete(k);
  }
  const s = q.toString();
  return s ? `${path}?${s}` : path;
}

/** Filter chips as links (old portal: .chip buttons with counts). */
export function Chips({
  path,
  params,
  param,
  options,
}: {
  path: string;
  params: SP;
  param: string;
  options: { value: string; label: React.ReactNode; count?: number }[];
}) {
  const current = sp(params, param);
  return (
    <div className="flex flex-wrap gap-1.5">
      {options.map((o) => (
        <Link
          key={o.value || "_all"}
          href={hrefWith(path, params, { [param]: o.value })}
          aria-current={current === o.value ? "true" : undefined}
          className={cn(
            "rounded-full border px-3 py-1 text-xs",
            current === o.value ? "bg-primary text-primary-foreground border-primary" : "hover:bg-accent",
          )}
        >
          {o.label}
          {o.count != null && <span className="ml-1.5 tabular-nums opacity-70">{o.count}</span>}
        </Link>
      ))}
    </div>
  );
}

/** A sortable column header (?sort=&dir=). */
export function SortHead({
  path,
  params,
  field,
  children,
  className,
}: {
  path: string;
  params: SP;
  field: string;
  children: React.ReactNode;
  className?: string;
}) {
  const sort = sp(params, "sort");
  const dir = sp(params, "dir") === "desc" ? "desc" : "asc";
  const active = sort === field;
  return (
    <TableHead className={className}>
      <Link
        href={hrefWith(path, params, { sort: field, dir: active && dir === "asc" ? "desc" : "asc" })}
        className="inline-flex items-center gap-1"
      >
        {children}
        {active && (dir === "asc" ? <ArrowUp className="size-3" /> : <ArrowDown className="size-3" />)}
      </Link>
    </TableHead>
  );
}

/** Sort rows by a field from the URL (strings and numbers; empty last). */
export function sortRows<T>(rows: T[], params: SP, fallback: string, get: (row: T, field: string) => unknown): T[] {
  const field = sp(params, "sort") || fallback;
  const dir = sp(params, "dir") === "desc" ? -1 : 1;
  return [...rows].sort((a, b) => {
    const x = get(a, field);
    const y = get(b, field);
    const ex = x == null || x === "";
    const ey = y == null || y === "";
    if (ex || ey) return ex === ey ? 0 : ex ? 1 : -1;
    if (typeof x === "number" && typeof y === "number") return (x - y) * dir;
    return String(x).localeCompare(String(y), undefined, { numeric: true }) * dir;
  });
}

/** The rows loaded so far: ?page=3 is the first three pages together (more load while you scroll). */
export function pageOf<T>(rows: T[], params: SP, size = 50) {
  const pages = Math.max(1, Math.ceil(rows.length / size));
  const page = Math.min(pages, Math.max(1, Number(sp(params, "page")) || 1));
  const shown = Math.min(page * size, MOST_ROWS);
  return { items: rows.slice(0, shown), page: 1, pageSize: shown, total: rows.length };
}

/** Counts per value of `key` among rows (for chip counts and select options). */
export function facet<T>(rows: readonly T[], key: (r: T) => string | null | undefined) {
  const o: Record<string, number> = {};
  for (const r of rows) {
    const k = key(r) ?? "";
    o[k] = (o[k] ?? 0) + 1;
  }
  return o;
}

/** Normalise for search: upper-case letters and digits only (old portal: norm()). */
export const norm = (s: unknown) =>
  String(s ?? "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
