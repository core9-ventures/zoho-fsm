import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Download } from "lucide-react";
import { sp, type SP } from "@/components/ds/domain/list-tools";
import { PageHeader } from "@/components/ds/domain/widgets";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requireUser } from "@/lib/ds/auth";
import { can } from "@/lib/ds/permissions";
import { loadDrill } from "@/modules/ds/boards";

export const metadata: Metadata = { title: "Records behind a figure" };

const SHOW = 600;

/** The records behind a widget, a bar or a pivot cell (legacy builder.js:287-303 drill-through). */
export default async function DrillPage({
  params,
  searchParams,
}: {
  params: Promise<{ code: string }>;
  searchParams: Promise<SP>;
}) {
  const { code } = await params;
  const q = await searchParams;
  const user = await requireUser();
  const w = sp(q, "w");
  const g = sp(q, "g") || undefined;
  const g2 = sp(q, "g2") || undefined;
  const d = await loadDrill(user, code, w, g, g2);
  if (!d) notFound();
  const search = sp(q, "q").trim().toLowerCase();
  const cols = Math.min(d.head.length, 9);
  const rows = search ? d.rows.filter((r) => r.cells.join(" ").toLowerCase().includes(search)) : d.rows;
  const exportUrl = (format: string) =>
    `/api/v1/ds/boards/drill?${new URLSearchParams({ code, w, ...(g ? { g } : {}), ...(g2 ? { g2 } : {}), format })}`;

  return (
    <div className="space-y-4">
      <p className="text-muted-foreground text-xs">
        <Link href={`/ds/dashboard/screens/${encodeURIComponent(code)}`} className="hover:underline">
          Back to {d.board.name}
        </Link>
      </p>
      <PageHeader
        eyebrow={`The ${d.noun} behind this figure`}
        title={d.title}
        actions={
          can(user, "export") ? (
            <>
              <Button asChild variant="outline" size="sm">
                <a href={exportUrl("xlsx")}>
                  <Download /> Excel
                </a>
              </Button>
              <Button asChild variant="outline" size="sm">
                <a href={exportUrl("csv")}>CSV</a>
              </Button>
            </>
          ) : undefined
        }
      />
      <form className="flex max-w-md gap-2">
        <input type="hidden" name="w" value={w} />
        {g && <input type="hidden" name="g" value={g} />}
        {g2 && <input type="hidden" name="g2" value={g2} />}
        <Input name="q" defaultValue={sp(q, "q")} placeholder={`Search these ${d.noun}`} aria-label="Search" />
        <Button type="submit" variant="outline">
          Search
        </Button>
      </form>
      <p className="text-muted-foreground text-sm">
        {rows.length.toLocaleString()} {d.noun}
        {rows.length > SHOW ? `, first ${SHOW} shown (export for all)` : ""}
      </p>
      <div className="overflow-x-auto rounded-lg border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-10">#</TableHead>
              {d.head.slice(0, cols).map((h) => (
                <TableHead key={h}>{h}</TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.slice(0, SHOW).map((r, i) => (
              <TableRow key={i}>
                <TableCell className="text-muted-foreground text-xs">{i + 1}</TableCell>
                {r.cells.slice(0, cols).map((c, j) => (
                  <TableCell key={j} className={d.types[j] === "num" ? "text-right tabular-nums" : "text-sm"}>
                    {j === 0 && r.href ? (
                      <Link href={r.href} className="text-primary hover:underline">
                        {c || "—"}
                      </Link>
                    ) : (
                      c
                    )}
                  </TableCell>
                ))}
              </TableRow>
            ))}
            {!rows.length && (
              <TableRow>
                <TableCell colSpan={cols + 1} className="text-muted-foreground py-6 text-center text-sm">
                  Nothing here.
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}
