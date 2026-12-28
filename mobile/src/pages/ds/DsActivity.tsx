import { useState } from "react";
import { dsApi, type DsActivityItem } from "../../api";
import { ListScreen } from "../../components/ListScreen";
import { useAsync } from "../../data/useAsync";
import { Badge } from "../../ui/kit";
import { DsBar, DsTileCard, useDs } from "./dsShared";

const AREAS = ["Vehicle", "Device", "Record", "Import", "Config", "Transporter", "Dataset", "Invoice", "Correction"];

function Item({ a }: { a: DsActivityItem }) {
  const [open, setOpen] = useState(false);
  return (
    <button type="button" onClick={() => setOpen((o) => !o)} className="bg-card block w-full space-y-1 rounded-xl border p-3 text-left">
      <div className="flex flex-wrap items-center gap-2">
        <Badge>{a.area}</Badge>
        <p className="text-sm font-medium">{a.action}</p>
      </div>
      <p className="text-sm">{a.label}</p>
      <p className="text-muted-foreground text-xs">
        {a.at} · {a.who}
      </p>
      {open && (
        <div className="space-y-1 pt-1">
          {a.reason && <p className="text-xs">Reason: {a.reason}</p>}
          {a.changes.map((c, i) => (
            <p key={i} className="text-xs">
              <span className="text-muted-foreground">{c.field}:</span> {c.from || "(empty)"} → {c.to || "(empty)"}
            </p>
          ))}
          {a.moreChanges > 0 && <p className="text-muted-foreground text-xs">and {a.moreChanges} more on the website</p>}
        </div>
      )}
      {!open && (a.changes.length > 0 || a.reason) && <p className="text-muted-foreground text-xs">Tap to see what changed</p>}
    </button>
  );
}

/** Activity log: who changed what, and when (newest first). */
export function DsActivity() {
  const { version } = useDs();
  const counts = useAsync(() => dsApi.activity({ pageSize: 1 }), [version]);
  return (
    <ListScreen<DsActivityItem>
      title="Activity log"
      subtitle={(n) => `${n} changes`}
      top={
        <div className="space-y-3">
          <DsBar />
          {counts.data && (
            <div className="grid grid-cols-2 gap-2">
              <DsTileCard label="Changes today" value={counts.data.today} />
              <DsTileCard label="Last 7 days" value={counts.data.week} />
            </div>
          )}
        </div>
      }
      searchPlaceholder="Person, record, action or field"
      filters={[{ key: "area", label: "Area", options: [{ value: "", label: "All areas" }, ...AREAS.map((a) => ({ value: a, label: a }))] }]}
      fetchPage={(q) => dsApi.activity(q)}
      itemKey={(a) => a.id}
      empty="No changes match."
      version={version}
      renderItem={(a) => <Item a={a} />}
    />
  );
}
