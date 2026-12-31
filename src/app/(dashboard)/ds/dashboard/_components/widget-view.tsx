import Link from "next/link";
import { Search } from "lucide-react";
import { HBars, Panel } from "@/components/ds/domain/widgets";
import { MonthColumns } from "@/components/ds/domain/record-table";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { WidgetResult } from "@/modules/ds/boards";

const PAL = ["#9085e9", "#d95926", "#199e70", "#c98500", "#3987e5", "#d55181", "#0ca30c", "#6b6480"];
const fmt = (v: number) => Number(v).toLocaleString("en-PK", { maximumFractionDigits: Number.isInteger(v) ? 0 : 1 });

function Line({ data }: { data: { label: string; v: number }[] }) {
  const max = Math.max(1, ...data.map((d) => d.v));
  const W = 300;
  const H = 120;
  const pts = data.map((d, i) => `${(i / Math.max(1, data.length - 1)) * W},${H - (d.v / max) * (H - 10)}`).join(" ");
  return (
    <div className="space-y-1">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="reveal-x h-32 w-full"
        preserveAspectRatio="none"
        role="img"
        aria-label="Line chart"
      >
        <polyline
          points={pts}
          fill="none"
          stroke="currentColor"
          strokeWidth={2}
          className="text-primary"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      <div className="text-muted-foreground flex justify-between text-xs">
        <span>{data[0]?.label}</span>
        <span>{data.at(-1)?.label}</span>
      </div>
    </div>
  );
}

function Donut({ data, href }: { data: { k: string; label: string; v: number }[]; href?: (k: string) => string }) {
  const total = data.reduce((a, d) => a + d.v, 0) || 1;
  let acc = 0;
  const stops = data.map((d, i) => {
    const a = (acc / total) * 100;
    acc += d.v;
    return `${PAL[i % PAL.length]} ${a}% ${(acc / total) * 100}%`;
  });
  return (
    <div className="flex items-center gap-4">
      <div
        className="size-28 shrink-0 rounded-full"
        style={{
          background: `conic-gradient(${stops.join(",")})`,
          mask: "radial-gradient(circle, transparent 45%, black 46%)",
        }}
        role="img"
        aria-label="Donut chart"
      />
      <ul className="space-y-1 text-xs">
        {data.map((d, i) => (
          <li key={d.label}>
            <Wrap href={href?.(d.k)} className="flex items-center gap-2 hover:underline">
              <span className="size-2.5 rounded-sm" style={{ background: PAL[i % PAL.length] }} />
              {d.label} <span className="text-muted-foreground tabular-nums">{fmt(d.v)}</span>
            </Wrap>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** A link when there is somewhere to go, else plain content. */
function Wrap({ href, className, children }: { href?: string; className?: string; children: React.ReactNode }) {
  return href ? (
    <Link href={href} className={className}>
      {children}
    </Link>
  ) : (
    <span className={className}>{children}</span>
  );
}

/**
 * One builder widget, already computed on the server. With `drill` (the widget's drill-through URL), every figure
 * opens the records behind it (legacy builder.js drill / drillall).
 */
export function WidgetView({ r, actions, drill }: { r: WidgetResult; actions?: React.ReactNode; drill?: string }) {
  const g = (k: string, k2?: string) =>
    drill ? `${drill}&g=${encodeURIComponent(k)}${k2 != null ? `&g2=${encodeURIComponent(k2)}` : ""}` : undefined;
  const all =
    drill && r.kind !== "error" ? (
      <Link
        href={drill}
        className="text-muted-foreground hover:text-foreground p-1"
        title="Open the records behind this widget"
        aria-label="Open the records behind this widget"
      >
        <Search className="size-4" />
      </Link>
    ) : null;
  const extra =
    actions || all ? (
      <span className="flex items-center gap-1">
        {all}
        {actions}
      </span>
    ) : undefined;
  if (r.kind === "error")
    return (
      <Panel title={r.title} extra={extra}>
        <p className="text-muted-foreground text-sm">{r.message}</p>
      </Panel>
    );
  if (r.kind === "kpi")
    return (
      <Panel title={r.title} extra={extra}>
        <Wrap href={drill} className="block text-3xl font-semibold tabular-nums hover:underline">
          {fmt(r.value)}
        </Wrap>
        <p className="text-muted-foreground text-xs">{r.sub}</p>
      </Panel>
    );
  if (r.kind === "table")
    return (
      <Panel title={r.title} extra={extra}>
        <div className="max-h-80 overflow-auto">
          <Table>
            <TableHeader>
              <TableRow>
                {r.head.map((h) => (
                  <TableHead key={h}>{h}</TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {r.rows.map((row, i) => (
                <TableRow key={i}>
                  {row.map((c, j) => (
                    <TableCell key={j} className="text-xs">
                      {c}
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </Panel>
    );
  if (r.kind === "pivot")
    return (
      <Panel title={r.title} extra={extra}>
        <div className="max-h-80 overflow-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead />
                {r.cols.map((c) => (
                  <TableHead key={c}>{c}</TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {r.rows.map((row) => (
                <TableRow key={row.label}>
                  <TableCell className="font-medium">
                    <Wrap href={g(row.k)} className="hover:underline">
                      {row.label}
                    </Wrap>
                  </TableCell>
                  {row.cells.map((c, j) => (
                    <TableCell key={j} className="tabular-nums">
                      {c ? (
                        <Wrap href={g(row.k, r.colKeys[j])} className="hover:underline">
                          {fmt(c)}
                        </Wrap>
                      ) : (
                        ""
                      )}
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </Panel>
    );
  return (
    <Panel title={r.title} extra={extra}>
      {!r.data.length ? (
        <p className="text-muted-foreground text-sm">No data.</p>
      ) : r.viz === "column" ? (
        <MonthColumns data={r.data.map((d) => [d.label, d.v])} />
      ) : r.viz === "line" ? (
        <Line data={r.data} />
      ) : r.viz === "donut" ? (
        <Donut data={r.data} href={drill ? (k) => g(k)! : undefined} />
      ) : (
        <HBars
          rows={r.data.map((d) => [d.label, d.v])}
          href={drill ? (label) => g(r.data.find((d) => d.label === label)?.k ?? "")! : undefined}
        />
      )}
    </Panel>
  );
}
