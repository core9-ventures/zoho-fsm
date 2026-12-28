import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Gallery } from "@/components/ds/domain/gallery";
import { KV, RoleBadge, TamperTags, TypeBadge } from "@/components/ds/domain/record-bits";
import { Panel, StatusBadge } from "@/components/ds/domain/widgets";
import { PlaceLine } from "@/components/domain/place-line";
import { Badge } from "@/components/ui/badge";
import { formatDay } from "@/lib/ds/format";
import { dbFor, requireUser } from "@/lib/ds/auth";
import { can, canWriteRecords, fieldHidden, isPortalAdmin } from "@/lib/ds/permissions";
import { RestoreButton } from "@/components/ds/domain/restore-button";
import { Button } from "@/components/ui/button";
import { formatIn } from "@/lib/ds/tz";
import { evidenceFor, loadFleet } from "@/modules/ds/fleet";
import { toDsKind } from "@/modules/ds/records/records.kind";
import { trackOf } from "@/modules/ds/records/records.track";

export async function generateMetadata({ params }: { params: Promise<{ code: string }> }): Promise<Metadata> {
  return { title: `Record ${decodeURIComponent((await params).code)}` };
}

type Json = Record<string, unknown>;

/** One field visit (legacy cases.js:64-81 openItem / recFields): details, checks, evidence, signatures, corrections. */
export default async function RecordPage({ params }: { params: Promise<{ code: string }> }) {
  const code = decodeURIComponent((await params).code);
  const user = await requireUser();
  const fleet = await loadFleet(user);
  // By row: on "All clients" a code two clients share carries its client's key, which the database does not know.
  const row = fleet.recordExtra.get(code)?.id;
  const r = await dbFor(user).serviceRecord.findFirst({ where: row ? { id: row } : { code } });
  const d = fleet.records.find((x) => x.id === code);
  const vid = d?.vid ?? r?.vid;
  if (!r || (vid && !fleet.vOk(vid))) notFound();
  const v = vid ? fleet.vmap[vid] : undefined;
  const hide = (k: Parameters<typeof fieldHidden>[1]) => fieldHidden(user, k);
  // FSM stores PHOTO/VIDEO/DOCUMENT; the gallery compares ds-job's words.
  const evidence = hide("pics")
    ? []
    : ((await evidenceFor(user, [r.id])).get(r.id) ?? []).map((f) => ({ ...f, kind: toDsKind(f.kind) }));
  const checks = Object.entries((r.checks ?? {}) as Json).filter(([, on]) => on);
  const hwCheck = Object.entries((r.hwCheck ?? {}) as Json);
  const gps = (r.gps ?? null) as Json | null;
  const track = trackOf(r.extra);
  const sig = (r.sig ?? null) as Json | null;
  const corrections = (Array.isArray(r.corrections) ? r.corrections : []) as Json[];
  const caseId = d?.caseId;
  const tz = user.client.timeZone;

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <p className="text-muted-foreground text-xs">
          {r.module === "Installation" ? (
            <Link href="/ds/installation" className="hover:underline">
              Installation
            </Link>
          ) : (
            <Link href="/ds/service?tab=records" className="hover:underline">
              Service
            </Link>
          )}{" "}
          · {formatDay(r.date ? r.date.toISOString().slice(0, 10) : null)}
        </p>
        <h1 className="text-2xl font-semibold">
          <span className="font-mono">{r.plate || "No vehicle"}</span> · {r.type}
        </h1>
        <div className="flex flex-wrap gap-1.5">
          <StatusBadge status={r.status} of="record" />
          <TypeBadge type={r.type} role={d?.svcRole} />
          <RoleBadge role={d?.svcRole} />
          {r.importedAt && <Badge variant="secondary">Old portal</Badge>}
          {r.locked && <Badge variant="outline">Locked</Badge>}
          {r.archived && <Badge variant="secondary">Archived</Badge>}
          {r.archived && isPortalAdmin(user) && <RestoreButton kind="record" code={r.code} />}
          {r.voided && <Badge variant="secondary">Voided</Badge>}
          {r.needsVerify && <Badge className="border-0 bg-amber-500/15 text-amber-700">To verify</Badge>}
          {canWriteRecords(user) && !r.archived && (
            <Button size="sm" variant="outline" asChild className="ml-2">
              <Link href={`/ds/records/${encodeURIComponent(r.code)}/edit`}>
                {r.locked && !r.correction ? "Open form" : "Edit"}
              </Link>
            </Button>
          )}
          <Button size="sm" variant="outline" asChild className="ml-1">
            <Link href={`/ds/records/${encodeURIComponent(r.code)}/sdf`} target="_blank">
              Service form (PDF)
            </Link>
          </Button>
          {caseId && !hide("tamper") && (
            <Link href={`/ds/service/cases/${encodeURIComponent(caseId)}`}>
              <Badge variant="destructive">Tampering case</Badge>
            </Link>
          )}
        </div>
      </div>

      <Panel title="Visit details">
        <KV
          items={[
            [
              "Date and time",
              [formatDay(r.date ? r.date.toISOString().slice(0, 10) : null), r.time].filter(Boolean).join(" "),
            ],
            [
              "Vehicle",
              v ? (
                <Link href={`/ds/fleet/${encodeURIComponent(v.id)}`} className="font-mono hover:underline">
                  {v.plate}
                </Link>
              ) : (
                r.plate || "—"
              ),
            ],
            ["Transporter", v?.transporter || "—"],
            ...(hide("tech") ? [] : ([["Technician", r.techName || "—"]] as [string, React.ReactNode][])),
            ...(hide("device")
              ? []
              : ([
                  [
                    "Device",
                    r.device ? (
                      <Link href={`/ds/devices/${encodeURIComponent(r.device)}`} className="font-mono hover:underline">
                        {r.device}
                      </Link>
                    ) : (
                      "—"
                    ),
                  ],
                  [
                    "New device",
                    r.newDevice ? (
                      <Link href={`/ds/devices/${encodeURIComponent(r.newDevice)}`} className="font-mono hover:underline">
                        {r.newDevice}
                      </Link>
                    ) : (
                      "—"
                    ),
                  ],
                  ["Device model", r.deviceModel || "—"],
                  ["IMEI", r.imei || "—"],
                ] as [string, React.ReactNode][])),
            ["Removed device went to", r.removeTo || "—"],
            ["Vehicle leaving the fleet", r.leaving ? "Yes" : "No"],
            ["Location", r.location || (gps ? `${gps.lat}, ${gps.lng}` : "—")],
            ["PO", r.po || "—"],
            ["Source", r.src || (r.source === "PORTAL" ? "Portal" : "—")],
            [
              "Record id",
              <span key="id" className="font-mono text-xs">
                {r.code}
              </span>,
            ],
          ]}
        />
        {!hide("notes") && r.notes && <p className="mt-4 text-sm whitespace-pre-wrap">{r.notes}</p>}
      </Panel>

      {user.core9 && !hide("tech") && (track.start || track.end) && (
        <Panel title="Where the technician was">
          <div className="space-y-1">
            {track.start && <PlaceLine label={`${track.start.by} started`} place={track.start} when={formatIn(new Date(track.start.at), tz)} />}
            {track.end && <PlaceLine label={`${track.end.by} finished`} place={track.end} when={formatIn(new Date(track.end.at), tz)} />}
          </div>
        </Panel>
      )}

      {(!hide("tamper") && r.tampering.length > 0) || checks.length > 0 || hwCheck.length > 0 ? (
        <Panel title="Checks">
          <div className="space-y-3">
            {!hide("tamper") && r.tampering.length > 0 && (
              <div className="space-y-1">
                <p className="text-muted-foreground text-xs">Tampering found</p>
                <TamperTags items={r.tampering} />
              </div>
            )}
            {checks.length > 0 && (
              <div className="space-y-1">
                <p className="text-muted-foreground text-xs">Checklist</p>
                <div className="flex flex-wrap gap-1.5">
                  {checks.map(([k]) => (
                    <Badge key={k} variant="outline">
                      ✓ {k}
                    </Badge>
                  ))}
                </div>
              </div>
            )}
            {hwCheck.length > 0 && (
              <div className="space-y-1">
                <p className="text-muted-foreground text-xs">Hardware check</p>
                <div className="flex flex-wrap gap-1.5">
                  {hwCheck.map(([k, s]) => (
                    <Badge key={k} variant={s === "OK" || s === "Replaced" ? "outline" : "destructive"}>
                      {k}: {String(s)}
                    </Badge>
                  ))}
                </div>
              </div>
            )}
          </div>
        </Panel>
      ) : null}

      {!hide("pics") && (
        <Panel
          title="Pictures and evidence"
          extra={
            evidence.some((f) => f.kind === "image") && can(user, "pics") && canWriteRecords(user) ? (
              <Link href={`/ds/pictures?visit=${encodeURIComponent(r.code)}`} className="hover:underline">
                Turn or label pictures
              </Link>
            ) : undefined
          }
        >
          {evidence.length || Object.keys((r.links ?? {}) as Json).length ? (
            <Gallery files={evidence} links={Object.entries((r.links ?? {}) as Record<string, string>)} />
          ) : (
            <p className="text-muted-foreground text-sm">No pictures attached to this visit.</p>
          )}
        </Panel>
      )}

      {sig && (sig.tech || sig.customer) ? (
        <Panel title="Signatures">
          <div className="flex flex-wrap gap-6">
            {(["tech", "customer"] as const).map((k) =>
              sig[k] ? (
                <figure key={k} className="space-y-1">
                  {/* eslint-disable-next-line @next/next/no-img-element -- stored data URL */}
                  <img src={String(sig[k])} alt={`${k} signature`} className="h-20 rounded border bg-white" />
                  <figcaption className="text-muted-foreground text-xs">
                    {k === "tech" ? "Technician" : `Customer${sig.customerName ? ` · ${sig.customerName}` : ""}`}
                  </figcaption>
                </figure>
              ) : null,
            )}
          </div>
        </Panel>
      ) : null}

      {(r.correction || corrections.length > 0) && (
        <Panel title="Corrections">
          <ul className="space-y-2 text-sm">
            {[...(r.correction ? [{ ...(r.correction as Json), open: true }] : []), ...corrections].map((c, i) => (
              <li key={i} className="rounded border p-2">
                <span className="font-medium">{String(c.by ?? "—")}</span>
                <span className="text-muted-foreground"> · {c.at ? formatIn(new Date(Number(c.at)), tz) : ""}</span>
                {c.open ? (
                  <Badge className="ml-2" variant="secondary">
                    Open
                  </Badge>
                ) : null}
                <p>{String(c.reason ?? "")}</p>
              </li>
            ))}
          </ul>
        </Panel>
      )}
    </div>
  );
}
