import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { KV, TamperTags, TypeBadge } from "@/components/ds/domain/record-bits";
import { Panel, StatusBadge } from "@/components/ds/domain/widgets";
import { formatDay } from "@/lib/ds/format";
import { requireUser } from "@/lib/ds/auth";
import { fieldHidden } from "@/lib/ds/permissions";
import { daysBetween } from "@/modules/ds/fleet/derive";
import { loadFleet } from "@/modules/ds/fleet";

export const metadata: Metadata = { title: "Tampering case" };

/** One tampering case (legacy cases.js:64-81 openItem for c:…): the case, its matching visit, follow-ups. */
export default async function CasePage({ params }: { params: Promise<{ id: string }> }) {
  const id = decodeURIComponent((await params).id);
  const user = await requireUser();
  if (fieldHidden(user, "tamper")) notFound();
  const fleet = await loadFleet(user);
  const c = fleet.casesAll.find((x) => x.id === id);
  if (!c || (c.vid && !fleet.vOk(c.vid))) notFound();
  const t = c.ticket;
  const v = c.vid ? fleet.vmap[c.vid] : undefined;

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <p className="text-muted-foreground text-xs">
          <Link href="/ds/service?tab=tampering" className="hover:underline">
            Tampering cases
          </Link>{" "}
          · {formatDay(c.date)}
        </p>
        <h1 className="text-2xl font-semibold">
          <span className="font-mono">{c.plate || "Vehicle not named"}</span> · Tampering case
        </h1>
        <StatusBadge status={c.status} of="case" />
      </div>
      <Panel title="Case">
        <KV
          items={[
            ["Parts tampered", c.tampering.length ? <TamperTags items={c.tampering} /> : "Not specified"],
            ["Reported on", formatDay(c.date)],
            ["How it was found", c.src],
            ["Status", c.status],
            ["Closed on", t?.closed ? formatDay(String(t.closed)) : "—"],
            ["Days to close", t?.closed ? String(Math.max(0, daysBetween(t.date, t.closed as string))) : "—"],
            ["Follow-up reports", c.followups.length ? c.followups.map((f) => formatDay(f.date)).join(", ") : "—"],
            [
              "Vehicle",
              v ? (
                <Link href={`/ds/fleet/${encodeURIComponent(v.id)}?tab=history`} className="font-mono hover:underline">
                  {v.plate}
                </Link>
              ) : (
                "—"
              ),
            ],
            ["Transporter", v?.transporter || "—"],
          ]}
        />
      </Panel>
      <Panel title="Field visit to the vehicle">
        {c.rec ? (
          <Link
            href={`/ds/records/${encodeURIComponent(c.rec.id)}`}
            className="hover:bg-accent/50 flex flex-wrap items-center gap-2 rounded p-1 text-sm"
          >
            <TypeBadge type={c.rec.type} />
            <span>{formatDay(c.rec.date ?? null)}</span>
            {!fieldHidden(user, "tech") && c.rec.techName && (
              <span className="text-muted-foreground">{c.rec.techName}</span>
            )}
            <span className="text-primary ml-auto text-xs">Open visit ›</span>
          </Link>
        ) : (
          <p className="text-muted-foreground text-sm">
            No installation, service or redo visit is recorded for this vehicle within 7 days of the report.
          </p>
        )}
      </Panel>
    </div>
  );
}
