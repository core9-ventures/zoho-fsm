import { useState } from "react";
import { Download } from "lucide-react";
import { useParams } from "react-router-dom";
import { dsApi } from "../../api";
import { useAsync } from "../../data/useAsync";
import { saveFile } from "../../lib/files";
import { Button, LoadError, Spinner } from "../../ui/kit";
import { useToast } from "../../ui/toast";
import { PageHeader, Row } from "../../ui/parts";
import { DsBar, useDs } from "./dsShared";

/** Reports: the website's twelve DriveSense reports. */
export function DsReports() {
  const { version } = useDs();
  const { data, error, loading, reload } = useAsync(() => dsApi.reports(), [version]);
  return (
    <div className="space-y-4">
      <PageHeader title="Reports" subtitle="Open one to read it, or download it as Excel." />
      <DsBar />
      {!data ? (
        loading ? (
          <Spinner />
        ) : error ? (
          <LoadError error={error} onRetry={() => void reload()} />
        ) : null
      ) : (
        <ul className="space-y-2">
          {data.map((r) => (
            <li key={r.key}>
              <Row to={`/ds/reports/${r.key}`}>
                <p className="font-medium">{r.title}</p>
              </Row>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** One report as a table, with Download (Excel) for people allowed to export. */
export function DsReport() {
  const { key = "" } = useParams();
  const { version, me } = useDs();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const { data: r, error, loading, reload } = useAsync(() => dsApi.report(key), [key, version]);
  if (!r) return loading ? <Spinner /> : error ? <LoadError error={error} onRetry={() => void reload()} /> : null;

  const download = async () => {
    setBusy(true);
    try {
      await saveFile(await dsApi.reportFile(key), `${key}-${me?.client.tag ?? "report"}.xlsx`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not download the report.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <PageHeader title={r.title} subtitle={`${me?.client.name ?? ""} · ${r.totalRows} rows`} back={{ to: "/ds/reports", label: "Reports" }} />
      {me?.can.export && (
        <Button onClick={() => void download()} busy={busy} className="w-full">
          <Download className="size-4" /> Download Excel
        </Button>
      )}
      {r.rows.length === 0 ? (
        <p className="text-muted-foreground rounded-md border border-dashed p-6 text-center text-sm">Nothing to report yet.</p>
      ) : (
        <div className="-mx-4 overflow-x-auto px-4">
          <table className="bg-card w-max min-w-full rounded-xl border text-xs">
            <thead>
              <tr className="border-b">
                {r.head.map((h) => (
                  <th key={h} className="px-2 py-2 text-left font-semibold whitespace-nowrap">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {r.rows.map((row, i) => (
                <tr key={i} className="border-b last:border-0">
                  {row.map((c, j) => (
                    <td key={j} className="px-2 py-1.5 whitespace-nowrap tabular-nums">
                      {c === null || c === undefined ? "" : typeof c === "number" && r.head[j]?.includes("%") ? `${c}%` : String(c)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {r.totalRows > r.rows.length && (
        <p className="text-muted-foreground text-center text-xs">First {r.rows.length} rows shown. Download for all {r.totalRows}.</p>
      )}
    </div>
  );
}
