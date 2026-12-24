import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/ds/auth";
import { can, pageAllowed } from "@/lib/ds/permissions";
import { formatIn, todayIn } from "@/lib/ds/tz";
import { buildReport, REPORTS, type ReportKey } from "@/modules/ds/reports";

export const metadata: Metadata = { title: "Report" };

/** Printable report (legacy pdf.js report PDF): "Save as PDF" in the print dialog downloads it. Needs `export`. */
export default async function ReportPrintPage({ params }: { params: Promise<{ key: string }> }) {
  const { key } = await params;
  const user = await requireUser();
  if (!can(user, "export") || !pageAllowed(user, "reports") || !REPORTS.some((r) => r[0] === key)) notFound();
  const r = await buildReport(user, key as ReportKey);
  const cell = (c: string | number, h: string) => (typeof c === "number" && h.includes("%") ? `${c}%` : c);
  return (
    <article className="mx-auto max-w-5xl space-y-5 bg-white p-8 text-sm text-neutral-900 shadow print:max-w-none print:p-0 print:shadow-none">
      <header className="flex items-start justify-between border-b pb-4">
        <div>
          <p className="text-xl font-bold">core9</p>
          <p className="text-neutral-500">DriveSense fleet services · {user.client.name}</p>
        </div>
        <div className="text-right">
          <p className="text-lg font-semibold">{r.title}</p>
          <p className="text-neutral-500">
            As of {todayIn(user.client.timeZone)} · printed {formatIn(new Date(), user.client.timeZone)}
          </p>
        </div>
      </header>
      {r.chart.kind === "rag" ? (
        <p>
          Serviced <b>{r.chart.g}</b> · To do <b>{r.chart.a}</b> · Missed <b>{r.chart.r}</b>
        </p>
      ) : null}
      {r.rows.length ? (
        <table className="w-full border-collapse text-xs">
          <thead>
            <tr className="border-b-2 border-neutral-800 text-left">
              {r.head.map((h) => (
                <th key={h} className="px-2 py-1.5 font-semibold">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {r.rows.map((row, i) => (
              <tr key={i} className="break-inside-avoid border-b border-neutral-200">
                {row.map((c, j) => (
                  <td key={j} className={`px-2 py-1 ${typeof c === "number" ? "text-right tabular-nums" : ""}`}>
                    {cell(c, r.head[j] ?? "")}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="text-neutral-500">{r.empty ?? "Nothing to report."}</p>
      )}
      <footer className="border-t pt-3 text-xs text-neutral-500">
        {r.rows.length} rows · Core9 DriveSense Service Portal
      </footer>
    </article>
  );
}
