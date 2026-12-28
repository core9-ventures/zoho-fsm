import { Link, useSearchParams } from "react-router-dom";
import { dsApi, type DsCase, type DsVehicleRow, type DsVisit } from "../../api";
import { ListScreen } from "../../components/ListScreen";
import { useAsync } from "../../data/useAsync";
import { Badge } from "../../ui/kit";
import { DsBar, DsTileCard, day, useDs } from "./dsShared";
import { VehicleCard } from "./DsFleet";

type Tab = "cycle" | "visits" | "tampering";

/** Service: the quarter's cycle (due, serviced, to do, missed), the service visits, and tampering cases. */
export function DsService() {
  const { version } = useDs();
  const [sp, setSp] = useSearchParams();
  const tab = (["cycle", "visits", "tampering"].includes(sp.get("tab") ?? "") ? sp.get("tab") : "cycle") as Tab;
  const s = useAsync(() => dsApi.service(), [version]);
  const sum = s.data;

  const top = (
    <div className="space-y-3">
      <DsBar />
      {sum && (
        <div className="grid grid-cols-2 gap-2">
          <DsTileCard label={`Serviced, ${sum.quarter}`} value={`${sum.serviced} of ${sum.due}`} hint={`${sum.completionPct}% of vehicles due`} to="/ds/service?tab=cycle&done=yes" />
          <DsTileCard label="Not yet serviced" value={sum.toDo} tone={sum.toDo ? "a" : "g"} to="/ds/service?tab=cycle&done=no" />
          <DsTileCard label="Missed last quarter" value={sum.missed} tone={sum.missed ? "r" : "g"} to="/ds/service?tab=cycle&rag=r" />
          <DsTileCard label="Redo visits this quarter" value={sum.redo} to="/ds/service?tab=visits&role=Redo" />
        </div>
      )}
      <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1" role="tablist">
        {(
          [
            ["cycle", "Quarterly cycle"],
            ["visits", "Visits"],
            ...(sum?.cases === null ? [] : [["tampering", `Tampering${sum ? ` (${sum.cases})` : ""}`]]),
          ] as [Tab, string][]
        ).map(([k, label]) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={tab === k}
            onClick={() => setSp({ tab: k })}
            className={`shrink-0 rounded-md px-3 py-1.5 text-sm font-medium ${tab === k ? "bg-accent" : "text-muted-foreground"}`}
          >
            {label}
          </button>
        ))}
      </div>
    </div>
  );

  if (tab === "visits")
    return (
      <ListScreen<DsVisit>
        key={`v${sp.toString()}`}
        title="Service"
        subtitle={(n) => `${n} visits`}
        top={top}
        searchPlaceholder="Plate, record or technician"
        filters={[
          {
            key: "role",
            label: "Visit",
            options: [
              { value: "", label: "All visits" },
              { value: "Service", label: "First of the quarter" },
              { value: "Redo", label: "Redo" },
            ],
            initial: sp.get("role") ?? "",
          },
        ]}
        fetchPage={(q) => dsApi.serviceVisits(q)}
        itemKey={(r) => r.code}
        empty="No visits match."
        version={version}
        renderItem={(r) => (
          <Link to={r.vid ? `/ds/fleet/${encodeURIComponent(r.vid)}` : "#"} className="bg-card block space-y-1 rounded-xl border p-3">
            <div className="flex flex-wrap items-center gap-2">
              <p className="font-medium">{r.plate ?? r.code}</p>
              {r.role === "Redo" && <Badge tone="amber">Redo</Badge>}
              {r.status && r.status !== "Submitted" && <Badge>{r.status}</Badge>}
              {r.tampering.length > 0 && <Badge tone="red">Tampering</Badge>}
            </div>
            <p className="text-muted-foreground text-sm">{[day(r.date), r.type, r.tech].filter(Boolean).join(" · ")}</p>
            <p className="text-muted-foreground text-xs">
              {r.code}
              {r.photos ? ` · ${r.photos} photos` : ""}
              {r.tampering.length ? ` · ${r.tampering.join(", ")}` : ""}
            </p>
          </Link>
        )}
      />
    );

  if (tab === "tampering")
    return (
      <ListScreen<DsCase>
        key={`t${sp.toString()}`}
        title="Service"
        subtitle={(n) => `${n} tampering cases`}
        top={top}
        searchPlaceholder="Plate or case"
        fetchPage={(q) => dsApi.serviceCases(q)}
        itemKey={(c) => c.id}
        empty="No tampering cases."
        version={version}
        renderItem={(c) => (
          <Link to={c.vid ? `/ds/fleet/${encodeURIComponent(c.vid)}` : "#"} className="bg-card block space-y-1 rounded-xl border p-3">
            <div className="flex flex-wrap items-center gap-2">
              <p className="font-medium">{c.plate ?? c.id}</p>
              <Badge tone={/closed|resolved|done/i.test(c.status) ? "green" : "red"}>{c.status}</Badge>
            </div>
            <p className="text-muted-foreground text-sm">{[day(c.date), c.source].join(" · ")}</p>
            <p className="text-muted-foreground text-xs">
              {c.tampering.join(", ") || "No item recorded"}
              {c.photos ? ` · ${c.photos} photos` : ""}
            </p>
          </Link>
        )}
      />
    );

  return (
    <ListScreen<DsVehicleRow>
      key={`c${sp.toString()}`}
      title="Service"
      subtitle={(n) => `${n} vehicles due`}
      top={top}
      searchPlaceholder="Plate or transporter"
      filters={[
        {
          key: "done",
          label: "Done",
          options: [
            { value: "", label: "All due" },
            { value: "yes", label: "Serviced" },
            { value: "no", label: "Not yet" },
          ],
          initial: sp.get("done") ?? "",
        },
        {
          key: "rag",
          label: "State",
          options: [
            { value: "", label: "Any" },
            { value: "a", label: "To do" },
            { value: "r", label: "Missed last quarter" },
          ],
          initial: sp.get("rag") ?? "",
        },
      ]}
      fetchPage={(q) => dsApi.serviceVehicles(q)}
      itemKey={(v) => v.code}
      empty="No vehicles match."
      version={version}
      renderItem={(v) => <VehicleCard v={v} />}
    />
  );
}
