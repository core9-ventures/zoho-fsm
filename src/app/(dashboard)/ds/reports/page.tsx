import type { Metadata } from "next";
import Link from "next/link";
import { sp, type SP } from "@/components/ds/domain/list-tools";
import { MonthColumns } from "@/components/ds/domain/record-table";
import { HBars, PageHeader, Panel, RagStack } from "@/components/ds/domain/widgets";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requireUser } from "@/lib/ds/auth";
import { can } from "@/lib/ds/permissions";
import { cn } from "@/lib/ds/utils";
import { buildReport, REPORTS, type ReportKey } from "@/modules/ds/reports";
import { ScreenWidgets } from "@/components/overview/screen-widgets";

export const metadata: Metadata = { title: "Reports" };

/** Executive reporting (legacy admin.js:98-103). */
export default async function ReportsPage({ searchParams }: { searchParams: Promise<SP> }) {
  const params = await searchParams;
  const user = await requireUser();
  const key = (REPORTS.some((r) => r[0] === sp(params, "rep")) ? sp(params, "rep") : "installation") as ReportKey;
  const r = await buildReport(user, key);
  const canExport = can(user, "export");

  return (
    <div className="space-y-4">
      <PageHeader
        eyebrow="Executive reporting"
        title="Reports"
        note="Ready-made reports. Pick one, then print it or download it."
        actions={
          canExport ? (
            <>
              <Button variant="outline" asChild>
                <a href={`/api/v1/ds/reports/${key}?format=csv`}>CSV</a>
              </Button>
              <Button variant="outline" asChild>
                <a href={`/api/v1/ds/reports/${key}?format=xlsx`}>Excel</a>
              </Button>
              <Button variant="outline" asChild>
                <a href={`/ds/reports/${key}`} target="_blank" rel="noopener">
                  PDF
                </a>
              </Button>
            </>
          ) : undefined
        }
      />

      <ScreenWidgets />
      <div className="flex flex-wrap gap-1.5">
        {REPORTS.map(([k, l]) => (
          <Link
            key={k}
            href={`/ds/reports?rep=${k}`}
            className={cn(
              "rounded-full border px-3 py-1 text-xs",
              k === key ? "bg-primary text-primary-foreground border-primary" : "hover:bg-accent",
            )}
          >
            {l}
          </Link>
        ))}
      </div>
      <Panel title={r.chartTitle}>
        {r.chart.kind === "rag" ? (
          <RagStack g={r.chart.g} a={r.chart.a} r={r.chart.r} href="/ds/service?tab=cycle" />
        ) : r.chart.kind === "cols" ? (
          <MonthColumns data={r.chart.data} />
        ) : (
          <HBars rows={r.chart.data} />
        )}
      </Panel>
      <div className="flex items-baseline justify-between">
        <h2 className="font-medium">{r.title}</h2>
        <span className="text-muted-foreground text-xs">
          {user.transporters.length ? `Limited to ${user.transporters.length} transporter(s)` : "All transporters"}
          {r.drill ? " · click a row to drill down" : ""}
        </span>
      </div>
      {r.rows.length ? (
        <Card className="py-0">
          <CardContent className="px-0">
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
                      <TableCell key={j} className={j ? "" : "font-medium"}>
                        {j === 0 && r.drill ? (
                          <Link href={r.drill(row)} className="hover:underline">
                            {c}
                          </Link>
                        ) : typeof c === "number" && r.head[j].includes("%") ? (
                          `${c}%`
                        ) : (
                          c
                        )}
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      ) : (
        <p className="text-muted-foreground rounded-lg border p-6 text-sm">
          {r.empty ?? "No data for this report yet."}
        </p>
      )}
    </div>
  );
}
