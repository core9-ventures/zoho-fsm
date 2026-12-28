import { Link, useParams, useSearchParams } from "react-router-dom";
import { dsApi, type DsDeviceRow } from "../../api";
import { ListScreen } from "../../components/ListScreen";
import { useAsync } from "../../data/useAsync";
import { Badge, LoadError, Spinner } from "../../ui/kit";
import { KV, PageHeader, Section } from "../../ui/parts";
import { DsBar, DsTileCard, StageBadge, useDs } from "./dsShared";

const STAGE_FILTER = [
  { value: "", label: "All" },
  { value: "Installed", label: "Installed" },
  { value: "Available", label: "Available" },
  { value: "Allocated", label: "Allocated" },
  { value: "Available,Allocated,Repaired", label: "In stock" },
  { value: "Removed,Awaiting Repair", label: "Awaiting repair" },
  { value: "Under Repair", label: "Under repair" },
  { value: "Repaired", label: "Repaired" },
  { value: "Scrap", label: "Scrap" },
];

/** Devices: every DriveSense device of the client, by stage and type. */
export function DsDevices() {
  const { version } = useDs();
  const [sp] = useSearchParams();
  const meta = useAsync(() => dsApi.devices({ pageSize: 1 }), [version]);
  const wanted = sp.get("stage") ?? "";
  const stages = STAGE_FILTER.some((o) => o.value === wanted) ? STAGE_FILTER : [...STAGE_FILTER, { value: wanted, label: wanted.replace(/,/g, " + ") }];
  const filters = [{ key: "stage", label: "Stage", options: stages, initial: wanted }];
  const types = meta.data?.types ?? [];
  if (types.length > 1)
    filters.push({ key: "type", label: "Type", options: [{ value: "", label: "All types" }, ...types.map((t) => ({ value: t, label: t }))], initial: sp.get("type") ?? "" });

  return (
    <ListScreen<DsDeviceRow>
      key={`${meta.data ? "m" : "-"}${sp.toString()}`}
      title="Devices"
      subtitle={(n) => `${n} devices`}
      top={<DsBar />}
      searchPlaceholder="Serial, plate or store"
      filters={filters}
      fetchPage={(q) => dsApi.devices(q)}
      itemKey={(d) => d.serial}
      empty="No devices match."
      version={version}
      renderItem={(d) => (
        <Link to={`/ds/devices/${encodeURIComponent(d.serial)}`} className="bg-card active:bg-muted/50 block space-y-1 rounded-xl border p-3">
          <div className="flex flex-wrap items-center gap-2">
            <p className="font-medium">{d.serial}</p>
            <StageBadge stage={d.stage} />
          </div>
          <p className="text-muted-foreground text-sm">{[d.client, d.type, d.plate ? `On ${d.plate}` : null, d.place].filter(Boolean).join(" · ")}</p>
        </Link>
      )}
    />
  );
}

/** One device: where it is now, and every move it made. */
export function DsDevice() {
  const { serial = "" } = useParams();
  const { version } = useDs();
  const { data: d, error, loading, reload } = useAsync(() => dsApi.device(serial), [serial, version]);
  if (!d) return loading ? <Spinner /> : error ? <LoadError error={error} onRetry={() => void reload()} /> : null;
  return (
    <div className="space-y-4">
      <PageHeader title={d.serial} subtitle={d.type ?? undefined} back={{ to: "/ds/devices", label: "Devices" }} />
      <StageBadge stage={d.stage} />
      <Section>
        <KV
          rows={[
            ["Vehicle", d.vid ? <Link to={`/ds/fleet/${encodeURIComponent(d.vid)}`} className="underline">{d.plate}</Link> : null],
            ["Store", d.store],
            ["Location", d.location],
            ["Owned by", d.ownership],
          ]}
        />
      </Section>
      <Section title="Moves">
        {d.moves.length === 0 && <p className="text-muted-foreground text-sm">No moves recorded in the portal.</p>}
        <ol className="space-y-3">
          {d.moves.map((m) => (
            <li key={m.id} className="border-l-2 pl-3 text-sm">
              <p className="text-muted-foreground text-xs">
                {m.at}
                {m.by ? ` · ${m.by}` : ""}
              </p>
              <p className="font-medium">
                {m.from ?? "?"} → {m.to ?? "?"}
              </p>
              <p className="text-muted-foreground text-xs">{[m.plate ? `Vehicle ${m.plate}` : null, m.vendor, m.location, m.reason].filter(Boolean).join(" · ")}</p>
            </li>
          ))}
        </ol>
      </Section>
    </div>
  );
}

/** Inventory: how many devices are in each stage, by type, and the stock per store. */
export function DsInventory() {
  const { version } = useDs();
  const { data, error, loading, reload } = useAsync(() => dsApi.inventory(), [version]);
  return (
    <div className="space-y-4">
      <PageHeader title="Inventory" subtitle={data ? `${data.total} devices` : undefined} />
      <DsBar />
      {!data ? (
        loading ? (
          <Spinner />
        ) : error ? (
          <LoadError error={error} onRetry={() => void reload()} />
        ) : null
      ) : (
        <>
          <div className="grid grid-cols-2 gap-2">
            {data.cats.map((c) => (
              <DsTileCard
                key={c.label}
                label={c.label}
                value={c.count}
                hint={c.byType.map((t) => `${t.count} ${t.type}`).join(" · ") || undefined}
                to={c.count ? c.to : null}
                tone={c.label === "Repair" && c.count ? "a" : c.label === "Scrap" && c.count ? "r" : ""}
              />
            ))}
          </div>
          {data.stores.length > 0 && (
            <Section title="Stock per store">
              <ul className="divide-y">
                {data.stores.map((s) => (
                  <li key={s.store} className="flex justify-between py-2 text-sm">
                    <span>{s.store}</span>
                    <Badge>{s.count}</Badge>
                  </li>
                ))}
              </ul>
            </Section>
          )}
        </>
      )}
    </div>
  );
}
