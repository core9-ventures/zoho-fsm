import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { sp, type SP } from "@/components/ds/domain/list-tools";
import { Gallery } from "@/components/ds/domain/gallery";
import { KV, RoleBadge, TamperTags, TypeBadge } from "@/components/ds/domain/record-bits";
import { LinkTabs, Panel, RagBadge, StatusBadge } from "@/components/ds/domain/widgets";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { formatDay } from "@/lib/ds/format";
import { dbFor, requireUser } from "@/lib/ds/auth";
import { can, canWrite, canWriteRecords, fieldHidden, isPortalAdmin } from "@/lib/ds/permissions";
import { canMove } from "@/modules/ds/moves";
import { canPlanVisits } from "@/modules/visits";
import { RemoveVehicleButton, RestoreButton } from "@/components/ds/domain/restore-button";
import { Button } from "@/components/ui/button";
import { CoilingSelect, HardwareTicks } from "@/components/ds/domain/vehicle-controls";
import { CAMS, EV_CATS, hwLabel } from "@/modules/ds/fleet/derive";
import { evidenceFor, vehicleLife } from "@/modules/ds/fleet";
import { loadFleet, otherClientWith, type DerivedRecord } from "@/modules/ds/fleet";
import { DropPictures } from "@/components/ds/domain/drop-pictures";
import { OldInstallationButton } from "@/components/ds/domain/old-installation-button";
import { PictureCard } from "@/app/(dashboard)/ds/pictures/_components/picture-card";
import { canUploadOldPictures } from "@/modules/ds/pictures/old-pictures.service";
import { picturesService } from "@/modules/ds/pictures/pictures.service";
import { canAddOldInstallations } from "@/modules/ds/records/records.track";
import { FleetFilterNotice, OtherClientNotice } from "@/components/ds/domain/other-client-notice";

const COMMON_HW = ["GPS", "SIM", "SD Card", "Harness"];

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  return { title: decodeURIComponent((await params).id) };
}

/** One vehicle (legacy views.js:245-262 vehicleDrawer): overview, service cycle, life, pictures. */
export default async function VehiclePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<SP>;
}) {
  const id = decodeURIComponent((await params).id);
  const qp = await searchParams;
  const user = await requireUser();
  const fleet = await loadFleet(user);
  const v = fleet.vmap[id];
  if (!v) {
    const other = await otherClientWith(user, "vehicle", id);
    if (other) return <OtherClientNotice what="vehicle" label={id} client={other} />;
    if (user.viewFleets.length)
      return <FleetFilterNotice what="vehicle" label={id} fleet={user.viewFleets.join(", ")} />;
    notFound();
  }
  // Outside the person's transporter scope = not found (old portal never listed it).
  if (fleet.scope.length && !fleet.scope.includes(v.transporter || "(none)")) notFound();

  const row = await dbFor(user).vehicle.findFirst({ where: { code: v.id }, select: { importedAt: true } });
  const tab = sp(qp, "tab") || "overview";
  const rs = (v.archived ? fleet.rByVAll[v.id] : fleet.rByV[v.id]) ?? [];
  const hidePics = fieldHidden(user, "pics");
  const hideTech = fieldHidden(user, "tech");
  const dueBy = formatDay(v.nextDue || null);
  const serviceDates =
    v.rag === "g" ? `Next one due by ${dueBy}.` : `Last service: ${v.lastService ? formatDay(v.lastService) : "none recorded"}. Due by ${dueBy}.`;
  const base = `/ds/fleet/${encodeURIComponent(v.id)}`;
  const recordIds = rs.map((r) => fleet.recordExtra.get(r.id)?.id).filter((x): x is string => !!x);

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <p className="text-muted-foreground text-xs">
          <Link href="/ds/fleet" className="hover:underline">
            Fleet
          </Link>{" "}
          · {v.fleet || "Vehicle"} · {v.transporter || "No transporter"}
        </p>
        <h1 className="font-mono text-2xl font-semibold">{v.plate}</h1>
        <div className="flex flex-wrap gap-1.5">
          <StatusBadge status={v.fleetStatus} of="vehicle" />
          <RagBadge rag={v.rag} full more={serviceDates} />
          {v.region && <Badge variant="outline">{v.region}</Badge>}
          {v.open > 0 && <Badge variant="secondary" data-explain="Visit records for this vehicle that are not finished yet.">{v.open} open</Badge>}
          {row?.importedAt && <Badge variant="secondary" data-explain="These records came from the old service portal.">Old portal</Badge>}
        </div>
        {canWriteRecords(user) && !v.archived && (
          <div className="flex flex-wrap gap-2 pt-1">
            {v.inFleet && (
              <Button size="sm" asChild>
                <Link href={`/ds/records/new?vid=${encodeURIComponent(v.id)}&type=Service`}>Log service</Link>
              </Button>
            )}
            {v.inFleet && v.fleetStatus !== "Removed" && canPlanVisits(user.fsm, user) && (
              <Button size="sm" variant="outline" asChild>
                <Link href={`/ds/visit/plan?vehicle=${encodeURIComponent(v.id)}`}>Plan a visit</Link>
              </Button>
            )}
            <Button size="sm" variant="outline" asChild>
              <Link
                href={`/ds/records/new?vid=${encodeURIComponent(v.id)}&type=${encodeURIComponent(v.devices.length ? "Device Replacement" : "New Installation")}`}
              >
                {v.devices.length ? "Installation activity" : "Install device"}
              </Link>
            </Button>
            {canAddOldInstallations(user) && (
              <OldInstallationButton vehicles={[]} vehicle={{ id: v.id, plate: v.plate }} photos={!hidePics && can(user, "pics")} />
            )}
            <Button size="sm" variant="outline" asChild>
              <Link href={`/ds/fleet/${encodeURIComponent(v.id)}/edit`}>Edit</Link>
            </Button>
            {canMove(user) && (
              <Button size="sm" variant="outline" asChild>
                <Link href={`/ds/fleet/move?vehicle=${encodeURIComponent(v.id)}`}>Move</Link>
              </Button>
            )}
            {isPortalAdmin(user) && v.fleetStatus !== "Removed" && (
              <RemoveVehicleButton code={v.id} plate={v.plate} devices={v.devices.map((d) => d.serial)} />
            )}
          </div>
        )}
      </div>
      {v.fleetStatus === "Removed" && (
        <Card className="border-amber-500/40 py-3">
          <CardContent className="px-4 text-sm">
            <div className="flex flex-wrap items-center gap-3">
              <span className="flex-1">
                <b>Removed vehicle.</b> Its records are kept, and it is in no vehicle counter or list. Visits already done stay in the service
                and invoicing totals.
                {!!v.archivedReason && <span className="text-muted-foreground block">Reason: {String(v.archivedReason)}</span>}
              </span>
              {isPortalAdmin(user) && <RestoreButton kind="vehicle" code={v.id} />}
            </div>
          </CardContent>
        </Card>
      )}

      <LinkTabs
        tabs={[
          { key: "overview", label: "Overview" },
          { key: "cycle", label: "Service cycle" },
          { key: "history", label: "Overall life" },
          { key: "pictures", label: "Pictures" },
        ]}
        current={tab}
        hrefFor={(k) => (k === "overview" ? base : `${base}?tab=${k}`)}
      />

      {tab === "overview" && (
        <div className="space-y-4">
          <Panel title="Fleet">
            <KV
              items={[
                ["Fleet name", v.fleet || "—"],
                ["Transporter", v.transporter || "—"],
                ["Region", v.region || "—"],
                ["City", v.city || "—"],
                ["Vehicle type", (v.vehicleType as string) || "—"],
                ["Make / model", [v.make, v.model, v.year].filter(Boolean).join(" ") || "—"],
              ]}
            />
          </Panel>
          <Panel title="Installed devices">
            {v.devices.length ? (
              <ul className="space-y-2">
                {v.devices.map((d) => (
                  <li key={d.serial}>
                    <Link
                      href={`/ds/devices/${encodeURIComponent(d.serial)}`}
                      className="hover:bg-accent/50 flex items-center gap-2 rounded p-1"
                    >
                      <span className="text-sm font-medium">{d.type}</span>
                      <span className="font-mono text-sm">{fieldHidden(user, "device") ? "•••" : d.serial}</span>
                      <StatusBadge status={d.stage} of="device" />
                      <span className="text-muted-foreground text-xs">
                        {(d.model as string) || "Model not recorded"}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-muted-foreground text-sm">
                No device installed.{" "}
                {v.fleetStatus === "Pending Installation" &&
                  "This vehicle stays out of the active fleet until a device is installed."}
              </p>
            )}
          </Panel>
          <Panel title="Hardware fitted">
            <HardwareTicks
              code={v.id}
              editable={canWrite(user) && !v.archived}
              items={[...CAMS, ...COMMON_HW].map((h) => ({ key: h, label: hwLabel(h), on: !!v.hw?.[h] }))}
            />
            {v.hw?.["Third Camera"] && (
              <div className="mt-3 flex items-center gap-2 text-sm">
                Back camera coiling SOP:{" "}
                {canWrite(user) && !v.archived ? (
                  <CoilingSelect code={v.id} done={v.backRedo === "Yes"} />
                ) : v.backRedo === "Yes" ? (
                  <Badge className="border-0 bg-emerald-600/15 text-emerald-700 dark:text-emerald-300">Completed</Badge>
                ) : (
                  <Badge className="border-0 bg-amber-500/15 text-amber-700 dark:text-amber-300">Pending</Badge>
                )}
              </div>
            )}
          </Panel>
          {v.remarks ? (
            <Panel title="Remarks">
              <p className="text-sm">{v.remarks as string}</p>
            </Panel>
          ) : null}
        </div>
      )}

      {tab === "cycle" && (
        <div className="space-y-4">
          <Panel title="Service cycle">
            <KV
              items={[
                ["Installation date", formatDay(v.installDate || null)],
                ["Last service", formatDay(v.lastService || null)],
                ["Service due by", v.svcNote ? "—" : formatDay(v.nextDue || null)],
                [
                  "Status",
                  v.svcNote ? <span className="text-muted-foreground">{v.svcNote}</span> : <RagBadge rag={v.rag} full more={serviceDates} />,
                ],
                ["Serviced this quarter", v.servicedQ ? "Yes" : "No"],
                ["Tampering cases", v.tamperCount],
              ]}
            />
          </Panel>
          <Panel title="Service history">
            <RecordList
              rs={rs.filter((r) => r.module === "Service")}
              hideTech={hideTech}
              empty="No services recorded"
            />
          </Panel>
        </div>
      )}

      {tab === "history" && (
        <Life fleet={fleet} vid={v.id} user={user} showPics={!hidePics} hideLife={fieldHidden(user, "life")} />
      )}

      {tab === "pictures" &&
        (hidePics ? (
          <p className="text-muted-foreground text-sm">Pictures are not shown for your account.</p>
        ) : (
          <Pictures rs={rs} recordIds={recordIds} fleet={fleet} user={user} car={{ id: v.id, plate: v.plate }} />
        ))}
    </div>
  );
}

function RecordList({ rs: list, hideTech, empty }: { rs: DerivedRecord[]; hideTech: boolean; empty: string }) {
  if (!list.length) return <p className="text-muted-foreground text-sm">{empty}</p>;
  return (
    <ul className="divide-y">
      {list.map((r) => (
        <li key={r.id}>
          <Link
            href={`/ds/records/${encodeURIComponent(r.id)}`}
            className="hover:bg-accent/50 flex flex-wrap items-center gap-2 px-1 py-2 text-sm"
          >
            <span className="text-muted-foreground w-24 shrink-0">{formatDay(r.date ?? null)}</span>
            <TypeBadge type={r.type} role={r.svcRole} />
            <RoleBadge role={r.svcRole} />
            <TamperTags items={r.tampering} />
            {!hideTech && r.techName && <span className="text-muted-foreground text-xs">{r.techName}</span>}
            <span className="text-muted-foreground ml-auto text-xs">{r.status}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

async function Life({
  fleet,
  vid,
  user,
  showPics,
  hideLife,
}: {
  fleet: Awaited<ReturnType<typeof loadFleet>>;
  vid: string;
  user: Awaited<ReturnType<typeof requireUser>>;
  showPics: boolean;
  hideLife: boolean;
}) {
  if (hideLife) return <p className="text-muted-foreground text-sm">The vehicle life is not shown for your account.</p>;
  const sub = (fleet.rByVAll[vid] ?? []).filter((r) => r.status === "Submitted");
  const n = (f: (r: (typeof sub)[number]) => boolean) => sub.filter(f).length;
  const summary: [string, number][] = [
    ["Installations", n((r) => r.type === "New Installation" || r.type === "Reinstallation")],
    ["Services", n((r) => r.svcRole === "Service")],
    ["Redo visits", n((r) => r.svcRole === "Redo")],
    ["Replacements / removals", n((r) => r.type === "Device Replacement" || r.type === "Device Removal")],
    ["Tampering cases", (fleet.cByV[vid] ?? []).length],
  ];
  const life = await vehicleLife(user, fleet, vid, showPics);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-1.5">
        {summary.map(([l, c]) => (
          <span key={l} className="rounded-full border px-3 py-1 text-xs">
            {l} <span className="ml-1 tabular-nums opacity-70">{c}</span>
          </span>
        ))}
      </div>
      <Card className="py-0">
        <CardContent className="px-0">
          {life.length ? (
            <ul className="divide-y">
              {life.map((e, i) => {
                const row = (
                  <div className="flex flex-wrap items-center gap-2 px-4 py-2 text-sm">
                    <span className="text-muted-foreground w-24 shrink-0">{formatDay(e.date || null)}</span>
                    {e.kind === "record" ? (
                      <TypeBadge type={e.title} />
                    ) : (
                      <Badge variant={e.kind === "case" ? "destructive" : "outline"}>{e.title}</Badge>
                    )}
                    <TamperTags items={e.tags} />
                    <span className="text-muted-foreground ml-auto text-xs">{e.note}</span>
                  </div>
                );
                return (
                  <li key={i}>
                    {e.href ? (
                      <Link href={e.href} className="hover:bg-accent/50 block">
                        {row}
                      </Link>
                    ) : (
                      row
                    )}
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="text-muted-foreground p-4 text-sm">No history recorded for this vehicle</p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

async function Pictures({
  rs,
  recordIds,
  fleet,
  user,
  car,
}: {
  car: { id: string; plate: string };
  rs: Awaited<ReturnType<typeof loadFleet>>["live"];
  recordIds: string[];
  fleet: Awaited<ReturnType<typeof loadFleet>>;
  user: Awaited<ReturnType<typeof requireUser>>;
}) {
  const [files, added] = await Promise.all([evidenceFor(user, recordIds), picturesService.ofVehicle(user, fleet, car.id)]);
  const mayAdd = canUploadOldPictures(user);
  const canEdit = can(user, "pics") && canWriteRecords(user);
  const withPics = rs
    .map((r) => ({
      r,
      files: files.get(fleet.recordExtra.get(r.id)?.id ?? "") ?? [],
      links: Object.entries(r.links ?? {}),
    }))
    .filter((x) => x.files.length || x.links.length);
  return (
    <div className="space-y-3">
      {mayAdd && (
        <DropPictures labels={EV_CATS} vehicle={car} vehicles={Object.values(fleet.vmap).filter((x) => fleet.vOk(x.id)).map((x) => ({ id: x.id, plate: x.plate }))} />
      )}
      {!withPics.length && !added.length && <p className="text-muted-foreground text-sm">No pictures recorded for this vehicle yet.</p>}
      {!!added.length && (
        <Panel title="Added to this vehicle" extra={added.length}>
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {added.map((p) => (
              <PictureCard key={p.id} picture={p} labels={EV_CATS} canEdit={canEdit} canRemove={mayAdd} />
            ))}
          </ul>
        </Panel>
      )}
      {withPics.map(({ r, files: fs, links }) => (
        <Panel
          key={r.id}
          title={
            <Link
              href={`/ds/records/${encodeURIComponent(r.id)}`}
              className="flex flex-wrap items-center gap-2 hover:underline"
            >
              <TypeBadge type={r.type} role={r.svcRole} />
              <RoleBadge role={r.svcRole} />
              <span className="text-muted-foreground text-sm font-normal">{formatDay(r.date ?? null)}</span>
            </Link>
          }
        >
          <Gallery files={fs} links={links} />
        </Panel>
      ))}
    </div>
  );
}
