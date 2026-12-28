import { useState } from "react";
import { Download, FileText } from "lucide-react";
import { Link } from "react-router-dom";
import { dsApi } from "../../api";
import { useAsync } from "../../data/useAsync";
import { saveFile } from "../../lib/files";
import { Badge, Button, LoadError, Spinner } from "../../ui/kit";
import { useToast } from "../../ui/toast";
import { PageHeader } from "../../ui/parts";
import { DsBar, DsTileCard, day, useDs } from "./dsShared";

const Chips = ({ options, value, onPick, label }: { options: { value: string; label: string }[]; value: string; onPick: (v: string) => void; label: string }) => (
  <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1" role="group" aria-label={label}>
    {options.map((o) => (
      <button
        key={o.value}
        type="button"
        onClick={() => onPick(o.value)}
        aria-pressed={value === o.value}
        className={`shrink-0 rounded-full border px-3 py-1.5 text-sm font-medium ${value === o.value ? "bg-primary text-primary-foreground border-transparent" : "bg-card"}`}
      >
        {o.label}
      </button>
    ))}
  </div>
);

/** Invoicing: the quarter's billing pack (billable vehicles, challans, billed stamps), with the Excel list and challan PDF. */
export function DsInvoicing() {
  const { version, me } = useDs();
  const toast = useToast();
  const [q, setQ] = useState("");
  const [act, setAct] = useState("services");
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<"" | "list" | "pdf">("");
  const { data, error, loading, reload } = useAsync(() => dsApi.invoicing({ q: q || undefined, act, open: open ? "1" : undefined }), [q, act, open, version]);

  const get = async (kind: "list" | "pdf") => {
    if (!data?.quarter) return;
    setBusy(kind);
    try {
      const tag = me?.client.tag ?? "billing";
      if (kind === "list") await saveFile(await dsApi.billingList(data.quarter, data.act, open), `${tag}-${data.quarter}-billable-vehicles.xlsx`);
      else await saveFile(await dsApi.billingChallans(data.quarter, data.act, open), `${tag}-${data.quarter}-challans.pdf`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not download the file.");
    } finally {
      setBusy("");
    }
  };

  return (
    <div className="space-y-4">
      <PageHeader title="Invoicing" subtitle={data?.quarterLabel ? `Billing pack · ${data.quarterLabel}` : "Billing pack"} />
      <DsBar />
      {data && (
        <>
          <Chips label="Quarter" options={data.quarters} value={data.quarter} onPick={setQ} />
          <Chips label="Activity" options={data.acts} value={data.act} onPick={setAct} />
          <Chips
            label="Show"
            options={[
              { value: "all", label: "All vehicles" },
              { value: "open", label: "Not billed yet" },
            ]}
            value={open ? "open" : "all"}
            onPick={(v) => setOpen(v === "open")}
          />
        </>
      )}
      {!data ? (
        loading ? (
          <Spinner />
        ) : error ? (
          <LoadError error={error} onRetry={() => void reload()} />
        ) : null
      ) : !data.quarter ? (
        <p className="text-muted-foreground rounded-md border border-dashed p-6 text-center text-sm">Nothing to bill yet.</p>
      ) : (
        <>
          <div className="grid grid-cols-3 gap-2">
            <DsTileCard label="Billable vehicles" value={data.total} />
            <DsTileCard label="With a challan" value={data.withChallan} tone={data.withChallan < data.total ? "a" : "g"} />
            <DsTileCard label="Billed" value={data.billed} tone={data.billed === data.total ? "g" : ""} />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Button variant="outline" onClick={() => void get("list")} busy={busy === "list"} disabled={!!busy}>
              <Download className="size-4" /> Vehicle list
            </Button>
            <Button variant="outline" onClick={() => void get("pdf")} busy={busy === "pdf"} disabled={!!busy || !data.withChallan}>
              <FileText className="size-4" /> Challans PDF
            </Button>
          </div>
          <p className="text-muted-foreground text-xs">Marking a quarter as billed and attaching challans stay on the website.</p>
          <ul className="space-y-2">
            {data.rows.map((r) => (
              <li key={r.key}>
                <Link to={`/ds/fleet/${encodeURIComponent(r.vid)}`} className="bg-card block space-y-1 rounded-xl border p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-medium">{r.plate}</p>
                    {data.act === "both" && <Badge>{r.activity}</Badge>}
                    <Badge tone={r.challan ? "green" : "amber"}>{r.challan ? "Challan" : "No challan"}</Badge>
                    {r.billed && <Badge tone="blue">Billed {day(r.billed)}</Badge>}
                  </div>
                  <p className="text-muted-foreground text-sm">{[r.fleet, r.transporter, r.device ? `Device ${r.device}` : null].filter(Boolean).join(" · ")}</p>
                  <p className="text-muted-foreground text-xs">Visits: {r.visits.split(", ").map((d) => day(d)).join(", ")}</p>
                </Link>
              </li>
            ))}
          </ul>
          {data.shown > data.rows.length && (
            <p className="text-muted-foreground text-center text-xs">First {data.rows.length} of {data.shown} shown. Download the list for all.</p>
          )}
        </>
      )}
    </div>
  );
}
