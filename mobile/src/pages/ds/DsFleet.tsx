import { Link, useParams, useSearchParams } from "react-router-dom";
import { dsApi, type DsVehicleRow } from "../../api";
import { ListScreen } from "../../components/ListScreen";
import { useAsync } from "../../data/useAsync";
import { Badge, LoadError, Spinner } from "../../ui/kit";
import { KV, PageHeader, Section } from "../../ui/parts";
import { DsBar, RagBadge, StageBadge, StatusBadge, day, useDs } from "./dsShared";

const STATUSES = [
  { value: "", label: "All" },
  { value: "Active", label: "Active" },
  { value: "Pending Installation", label: "Waiting for a device" },
  { value: "Not in register", label: "Not on the device list" },
  { value: "Removed", label: "Removed" },
];
const RAGS = [
  { value: "", label: "Any service" },
  { value: "g", label: "Serviced" },
  { value: "a", label: "To do" },
  { value: "r", label: "Missed" },
];

/** One vehicle in a list (Fleet, Service). */
export function VehicleCard({ v }: { v: DsVehicleRow }) {
  return (
    <Link to={`/ds/fleet/${encodeURIComponent(v.code)}`} className="bg-card active:bg-muted/50 block space-y-1 rounded-xl border p-3">
      <div className="flex flex-wrap items-center gap-2">
        <p className="font-medium">{v.plate}</p>
        <StatusBadge status={v.fleetStatus} />
        <RagBadge rag={v.rag} />
        {v.tamperCount > 0 && <Badge tone="red">{v.tamperCount} tampering</Badge>}
      </div>
      <p className="text-muted-foreground text-sm">{[v.client, v.fleet, v.transporter, v.region || v.city].filter(Boolean).join(" · ")}</p>
      <p className="text-muted-foreground text-xs">
        {[
          v.devices.length ? `Device ${v.devices.join(", ")}` : null,
          v.lastService ? `Last service ${day(v.lastService)}` : null,
          v.svcNote ?? null,
        ]
          .filter(Boolean)
          .join(" · ")}
      </p>
    </Link>
  );
}

/** Fleet: every vehicle tracked, with the website's filters (status, service, region, fleet). */
export function DsFleet() {
  const { version } = useDs();
  const [sp] = useSearchParams();
  const regions = useAsync(() => dsApi.fleet({ pageSize: 1 }), [version]);
  const filters = [
    { key: "status", label: "Status", options: STATUSES, initial: sp.get("status") ?? "" },
    { key: "rag", label: "Service", options: RAGS, initial: sp.get("rag") ?? "" },
  ];
  const r = regions.data;
  if (r?.regions.length)
    filters.push({ key: "region", label: "Region", options: [{ value: "", label: "All regions" }, ...r.regions.map((x) => ({ value: x, label: x }))], initial: sp.get("region") ?? "" });
  if (r && r.fleetTypes.length > 1)
    filters.push({ key: "fleet", label: "Fleet", options: [{ value: "", label: "All fleets" }, ...r.fleetTypes.map((x) => ({ value: x, label: x }))], initial: sp.get("fleet") ?? "" });

  return (
    <ListScreen<DsVehicleRow>
      key={`${r ? "r" : "-"}${sp.toString()}`}
      title="Fleet"
      subtitle={(n) => `${n} vehicles`}
      top={<DsBar />}
      searchPlaceholder="Plate, transporter, city or device serial"
      filters={filters}
      fetchPage={(q) => dsApi.fleet(q)}
      itemKey={(v) => v.code}
      empty="No vehicles match."
      version={version}
      renderItem={(v) => <VehicleCard v={v} />}
    />
  );
}

/** One vehicle: details, hardware, devices fitted, and its whole history (visits, cases, device moves). */
export function DsVehicle() {
  const { code = "" } = useParams();
  const { version } = useDs();
  const { data: v, error, loading, reload } = useAsync(() => dsApi.vehicle(code), [code, version]);
  if (!v) return loading ? <Spinner /> : error ? <LoadError error={error} onRetry={() => void reload()} /> : null;
  return (
    <div className="space-y-4">
      <PageHeader title={v.plate} subtitle={[v.client, v.fleet, v.transporter].filter(Boolean).join(" · ")} back={{ to: "/ds/fleet", label: "Fleet" }} />
      <div className="flex flex-wrap gap-2">
        <StatusBadge status={v.fleetStatus} />
        <RagBadge rag={v.rag} />
        {v.archived && <Badge tone="muted">Archived</Badge>}
        {v.tamperCount > 0 && <Badge tone="red">{v.tamperCount} tampering</Badge>}
      </div>
      <Section>
        <KV
          rows={[
            ["Plate ID", v.code],
            ["Region", v.region],
            ["City", v.city],
            ["Profile", v.profile],
            ["Installed", day(v.installDate)],
            ["Last service", day(v.lastService)],
            ["Next due by", day(v.nextDue)],
            ["Service", v.svcNote],
          ]}
        />
      </Section>
      {v.hardware.length > 0 && (
        <Section title="Hardware">
          <div className="flex flex-wrap gap-2">
            {v.hardware.map((h) => (
              <Badge key={h.name} tone={h.on === true ? "green" : h.on === false ? "red" : "muted"}>
                {h.name}
                {h.on === false ? ": no" : h.on === null ? ": ?" : ""}
              </Badge>
            ))}
          </div>
        </Section>
      )}
      {v.deviceList.length > 0 && (
        <Section title="Devices">
          <ul className="divide-y">
            {v.deviceList.map((d) => (
              <li key={d.serial}>
                <Link to={`/ds/devices/${encodeURIComponent(d.serial)}`} className="flex items-center justify-between gap-2 py-2 text-sm">
                  <span>
                    <span className="font-medium">{d.serial}</span>
                    {d.type && <span className="text-muted-foreground"> · {d.type}</span>}
                  </span>
                  <StageBadge stage={d.stage} />
                </Link>
              </li>
            ))}
          </ul>
        </Section>
      )}
      <Section title="History">
        {v.events.length === 0 && <p className="text-muted-foreground text-sm">Nothing recorded yet.</p>}
        <ol className="space-y-3">
          {v.events.map((e, i) => (
            <li key={`${e.date}-${i}`} className="border-l-2 pl-3">
              <p className="text-muted-foreground text-xs">{day(e.date)}</p>
              <p className="text-sm font-medium">{e.title}</p>
              {e.tags.length > 0 && (
                <div className="mt-1 flex flex-wrap gap-1">
                  {e.tags.map((t) => (
                    <Badge key={t}>{t}</Badge>
                  ))}
                </div>
              )}
              {e.note && <p className="text-muted-foreground mt-1 text-xs">{e.note}</p>}
            </li>
          ))}
        </ol>
      </Section>
    </div>
  );
}
