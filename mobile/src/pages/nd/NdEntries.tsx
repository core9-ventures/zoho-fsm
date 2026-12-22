import { Plus } from "lucide-react";
import { Link } from "react-router-dom";
import { ND_STATUS_LABEL, ndApi, type NdEntryDto } from "../../api/nd";
import { ListScreen } from "../../components/ListScreen";
import { useAsync } from "../../data/useAsync";
import { Row } from "../../ui/parts";
import { NdStatusBadge, loadNdOptions, splitSite, whenIn } from "./ndShared";

const STATUSES = ["WAITING", "OK", "NOT_OK", "ESCALATED"] as const;

/** Vehicle entries: each vehicle the gate sent for its test, newest first, with its result. */
export function NdEntries() {
  const { data: opts } = useAsync(() => loadNdOptions(), []);
  const tz = opts?.timeZone ?? "Asia/Karachi";
  const plants = opts && opts.sites.length > 1 ? opts.sites : [];
  return (
    <ListScreen<NdEntryDto>
      title="Vehicle entries"
      subtitle={(n) => `${n} ${n === 1 ? "entry" : "entries"}`}
      fetchPage={(q) => ndApi.entries(q)}
      searchPlaceholder="Search vehicle, transporter or device"
      filters={[
        { key: "status", label: "Result", options: [{ value: "", label: "All" }, ...STATUSES.map((s) => ({ value: s, label: ND_STATUS_LABEL[s] }))] },
        ...(plants.length
          ? [{ key: "site", label: "Plant", options: [{ value: "", label: "All plants" }, ...plants.map((s) => ({ value: s.code, label: splitSite(s.name).name }))] }]
          : []),
      ]}
      top={
        <Link to="/nd/entries/new" className="bg-primary text-primary-foreground flex items-center justify-center gap-2 rounded-md px-4 py-2.5 text-sm font-medium">
          <Plus className="size-4" /> New vehicle entry
        </Link>
      }
      itemKey={(e) => e.id}
      empty="No vehicle entries yet."
      renderItem={(e) => (
        <Row to={`/nd/entries/${e.id}`}>
          <div className="flex items-center justify-between gap-2">
            <p className="truncate font-semibold">{e.vehicleNo}</p>
            <NdStatusBadge status={e.testStatus} />
          </div>
          <p className="text-muted-foreground truncate text-xs">
            {splitSite(e.siteName).name}
            {e.transporter ? ` · ${e.transporter}` : ""}
          </p>
          <p className="text-muted-foreground text-xs">
            {whenIn(e.createdAt, tz)}
            {e.attempts > 1 ? ` · ${e.attempts} tries` : ""}
          </p>
        </Row>
      )}
    />
  );
}
