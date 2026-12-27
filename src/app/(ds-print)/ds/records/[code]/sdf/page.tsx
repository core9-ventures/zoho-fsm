import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { dbFor, requireUser } from "@/lib/ds/auth";
import { formatDay } from "@/lib/ds/format";
import { fieldHidden } from "@/lib/ds/permissions";
import { formatIn } from "@/lib/ds/tz";
import { CHECKS } from "@/modules/ds/fleet/derive";
import { loadFleet } from "@/modules/ds/fleet";
import { pictureLabel } from "@/modules/ds/records/visit-photos";
import { toDsKind } from "@/modules/ds/records/records.kind";

export const metadata: Metadata = { title: "Service Delivery Form" };

type Json = Record<string, unknown>;
const PHOTO_CATS = ["Before", "After", "During", "Tampering Evidence"];

function Section({ title, rows }: { title: string; rows: [string, React.ReactNode][] }) {
  return (
    <table className="w-full border-collapse text-xs">
      <thead>
        <tr>
          <th colSpan={2} className="bg-violet-700 px-2 py-1 text-left text-white">
            {title}
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map(([k, v]) => (
          <tr key={k} className="border-b">
            <td className="w-44 bg-violet-50 px-2 py-1 font-semibold">{k}</td>
            <td className="px-2 py-1">{v || "—"}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Service Delivery Form (legacy pdf.js:25-58 buildSDF), printable; "Save as PDF" in the print dialog downloads it. */
export default async function SdfPage({ params }: { params: Promise<{ code: string }> }) {
  const code = decodeURIComponent((await params).code);
  const user = await requireUser();
  const fleet = await loadFleet(user);
  const db = dbFor(user);
  const row = fleet.recordExtra.get(code)?.id;
  const r = await db.serviceRecord.findFirst({ where: row ? { id: row } : { code } });
  const vid = fleet.records.find((x) => x.id === code)?.vid ?? r?.vid;
  if (!r || (vid && !fleet.vOk(vid))) notFound();
  const v = vid ? fleet.vmap[vid] : undefined;
  const d = r.device ? fleet.dmap[r.device] : undefined;
  const tz = user.client.timeZone;
  const hidePics = fieldHidden(user, "pics");
  const files = hidePics
    ? []
    : await db.attachment.findMany({ where: { entityType: "RECORD", entityId: r.id }, orderBy: { createdAt: "asc" } });
  const gps = (r.gps ?? null) as Json | null;
  const sig = (r.sig ?? {}) as Json;
  const checks = Object.entries((r.checks ?? {}) as Json)
    .filter(([, x]) => x)
    .map(([k]) => k);
  const hw = Object.entries((r.hwCheck ?? {}) as Json);
  const day = r.date ? r.date.toISOString().slice(0, 10) : null;
  const photos = PHOTO_CATS.map(
    (c) => [c, files.filter((f) => f.category === c && toDsKind(f.kind) === "image").slice(0, 12)] as const,
  ).filter(([, x]) => x.length);
  const other = files.filter((f) => toDsKind(f.kind) !== "image" || !PHOTO_CATS.includes(f.category ?? ""));
  const links = Object.entries((r.links ?? {}) as Record<string, string>);

  return (
    <article className="mx-auto max-w-3xl space-y-4 bg-white p-8 text-sm text-neutral-900 shadow print:shadow-none">
      <header className="flex items-start justify-between border-b pb-3">
        <div>
          <p className="text-xl font-bold">core9</p>
          <p className="text-neutral-500">DriveSense Service Portal</p>
        </div>
        <div className="text-right">
          <p className="text-xl font-semibold">Service Delivery Form</p>
          <p className="text-xs">
            {r.type} · {r.code}
          </p>
        </div>
      </header>
      <Section
        title="Activity"
        rows={[
          ["Activity type", r.type],
          ["Status", r.locked ? "Submitted and locked" : r.status],
          ["Date", formatDay(day)],
          ["Time", r.time],
          ["Submitted", r.submittedAt ? formatIn(r.submittedAt, tz) : ""],
          ["Source", r.src || "Portal"],
        ]}
      />
      <Section
        title="Vehicle"
        rows={[
          ["Vehicle number", r.plate],
          ["Fleet name", v?.fleet],
          ["Transporter", v?.transporter],
          ["Region", v?.region],
          ["Hardware fitted", v?.profile],
          ["Vehicle type", [v?.vehicleType, v?.make, v?.model].filter(Boolean).join(" ")],
        ]}
      />
      <Section
        title="Device"
        rows={[
          ["Device serial", r.device],
          ["Replacement device", r.newDevice],
          ["Device type", d?.type || "DriveSense Device"],
          ["Device model", (d?.model as string) || r.deviceModel],
          ["Removed device sent to", r.type === "Device Removal" || r.type === "Device Replacement" ? r.removeTo : ""],
          ["Ownership", d?.ownership as string],
        ]}
      />
      <Section
        title="Technician & location"
        rows={[
          ["Technician", r.techName],
          ["Customer representative", sig.customerName as string],
          ["City / site", r.location],
          ["GPS", gps ? `${Number(gps.lat).toFixed(5)}, ${Number(gps.lng).toFixed(5)}` : "Not captured"],
          ["GPS source", gps?.src as string],
          ["PO number", r.po],
        ]}
      />
      <Section
        title="Findings"
        rows={[
          ["Tampering found", r.tampering.length ? r.tampering.join(", ") : "None"],
          ["Checklist completed", checks.length ? `${checks.length}/${CHECKS.length}: ${checks.join(", ")}` : ""],
          ["Hardware check", hw.map(([k, x]) => `${k}: ${x}`).join(" · ")],
          ["Technician notes", r.notes],
        ]}
      />
      {photos.map(([cat, list]) => (
        <section key={cat} className="break-inside-avoid space-y-2">
          <h2 className="text-sm font-semibold text-violet-700">{cat} photos</h2>
          <div className="grid grid-cols-3 gap-2">
            {list.map((f) => (
              <figure key={f.id}>
                {/* eslint-disable-next-line @next/next/no-img-element -- private file route */}
                <img
                  src={`/api/v1/attachments/${f.id}?inline=1`}
                  alt={`${cat} photo`}
                  className="aspect-[4/3] w-full rounded border object-cover"
                />
                <figcaption className="text-xs text-neutral-600">{pictureLabel(f.category, f.slot)}</figcaption>
              </figure>
            ))}
          </div>
        </section>
      ))}
      {(other.length > 0 || links.length > 0) && (
        <Section
          title="Evidence attachments"
          rows={[
            ...other.map((f) => [f.fileName, `${f.category ?? ""} · ${formatIn(f.createdAt, tz)}`] as [string, string]),
            ...links.map(([k, u]) => [k, u.slice(0, 80)] as [string, string]),
          ]}
        />
      )}
      <section className="grid break-inside-avoid grid-cols-2 gap-6 pt-2">
        {(["tech", "customer"] as const).map((k) => (
          <div key={k} className="space-y-1">
            <p className="text-xs font-semibold">{k === "tech" ? "Technician signature" : "Customer signature"}</p>
            <div className="flex h-24 items-center justify-center rounded border">
              {/* eslint-disable-next-line @next/next/no-img-element -- stored data URL */}
              {sig[k] ? <img src={String(sig[k])} alt={`${k} signature`} className="max-h-20" /> : null}
            </div>
            <p className="text-xs text-neutral-500">{k === "tech" ? r.techName : (sig.customerName as string)}</p>
          </div>
        ))}
      </section>
      <footer className="border-t pt-2 text-xs text-neutral-500">
        Printed {formatIn(new Date(), tz)} · Record {r.code} · DriveSense Service Portal
      </footer>
    </article>
  );
}
