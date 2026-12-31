/**
 * Delivery notes and quarter packs (legacy dnotes.js:6-40). Pure.
 * A delivery note is a signed scan covering one or more records; a quarter pack is every note for a quarter's
 * claims, labelled so Unilever can match it to the invoice.
 */
import { isBackCameraInstall, quarterOf, type DerivedRecord, type DerivedVehicle } from "@/modules/ds/fleet/derive";

export const DN_ACTS = {
  claim: "Service claims (one per vehicle)",
  all: "All activities",
  svc: "Services and redo visits",
  inst: "Installations",
  maint: "Replacements and removals",
} as const;
export type DnAct = keyof typeof DN_ACTS;
const DN_TYPES: Record<string, string[]> = {
  svc: ["Service", "Redo Service"],
  inst: ["New Installation", "Reinstallation"],
  maint: ["Device Replacement", "Device Removal"],
};
const QS: Record<string, string> = { "1": "01", "2": "04", "3": "07", "4": "10" };

export type Note = { code: string; attachmentId: string; recordCodes: string[]; vids: string[]; files: string[] };
export type PackRow = {
  id: string;
  recIds: string[];
  vid: string;
  plate: string;
  date: string;
  type: string;
  device: string;
  visits: string;
  fleet: string;
  transporter: string;
  /** Billing pack only: which activity the row bills. */
  activity?: BillingActivity;
};

/** The billing pack's activity choice: services (one claim per vehicle), installations, or both. */
export const BILLING_ACTS = {
  services: "Services",
  installations: "Installations",
  both: "Services and installations",
} as const;
export type BillingAct = keyof typeof BILLING_ACTS;
export type BillingActivity = "Service" | "Installation";

export const qLabel = (q: string) => {
  const [y, n] = q.split("-Q");
  return `Q${n} ${y}`;
};
const slug = (s: string) =>
  String(s || "")
    .replace(/[^A-Za-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

/** Notes per record code. */
export const notesByRecord = (notes: Note[]) => {
  const b = new Map<string, Note[]>();
  for (const d of notes) for (const id of d.recordCodes) (b.get(id) ?? b.set(id, []).get(id)!).push(d);
  return b;
};
export const notesFor = (row: { recIds: string[] }, byRec: Map<string, Note[]>) => [
  ...new Map(row.recIds.flatMap((id) => byRec.get(id) ?? []).map((d) => [d.code, d])).values(),
];

/**
 * Service claims: one row per active vehicle per quarter, for vehicles installed before the quarter began
 * (legacy dnotes.js:20-26 dnClaims). Same rule as the dashboard's "Serviced this quarter" (derive servicedQ): service and
 * redo visits count, and so does an installation that fitted a back camera; vehicles exempt from servicing are not claimed.
 */
export function dnClaims(records: DerivedRecord[], vmap: Record<string, DerivedVehicle>) {
  const g: Record<string, Record<string, DerivedRecord[]>> = {};
  for (const r of records) {
    if (r.status !== "Submitted" || !r.date || !r.vid) continue;
    if (!(["Service", "Redo Service"].includes(r.type) || isBackCameraInstall(r))) continue;
    const v = vmap[r.vid];
    const q = quarterOf(r.date);
    if (
      !v ||
      v.svcExempt ||
      v.fleetStatus !== "Active" ||
      !v.installDate ||
      v.installDate >= `${q.slice(0, 4)}-${QS[q.slice(-1)]}-01`
    )
      continue;
    ((g[q] ??= {})[r.vid] ??= []).push(r);
  }
  return Object.entries(g)
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([q, m]) => ({
      q,
      rs: Object.entries(m)
        .map(([vid, xs]) => {
          xs.sort((a, b) => a.date!.localeCompare(b.date!));
          return {
            id: xs[xs.length - 1].id,
            recIds: xs.map((x) => x.id),
            vid,
            plate: xs[0].plate ?? "",
            date: xs[0].date!,
            type: `Service claim · ${xs.length} visit${xs.length > 1 ? "s" : ""}`,
            device: xs[xs.length - 1].device ?? "",
            visits: xs.map((x) => x.date).join(", "),
            fleet: vmap[vid]?.fleet ?? "",
            transporter: vmap[vid]?.transporter ?? "",
          } satisfies PackRow;
        })
        .sort((a, b) => a.plate.localeCompare(b.plate)),
    }));
}

export function dnQuarters(act: DnAct, records: DerivedRecord[], vmap: Record<string, DerivedVehicle>) {
  if (act === "claim") return dnClaims(records, vmap);
  const types = act === "all" ? Object.values(DN_TYPES).flat() : DN_TYPES[act];
  const g: Record<string, DerivedRecord[]> = {};
  for (const r of records)
    if (r.status === "Submitted" && r.date && !r.history && types.includes(r.type)) (g[quarterOf(r.date)] ??= []).push(r);
  return Object.entries(g)
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([q, rs]) => ({
      q,
      rs: rs
        .sort((a, b) => a.date!.localeCompare(b.date!) || (a.plate ?? "").localeCompare(b.plate ?? ""))
        .map(
          (r) =>
            ({
              id: r.id,
              recIds: [r.id],
              vid: r.vid ?? "",
              plate: r.plate ?? "",
              date: r.date!,
              type: r.type,
              device: r.device ?? "",
              visits: r.date!,
              fleet: (r.vid && vmap[r.vid]?.fleet) || "",
              transporter: (r.vid && vmap[r.vid]?.transporter) || "",
            }) satisfies PackRow,
        ),
    }));
}

/** The label and file name every delivery-note picture carries (legacy dnotes.js:30-36 dnLabel). */
export function dnLabel(d: Note, recs: Map<string, DerivedRecord>, vmap: Record<string, DerivedVehicle>, q?: string) {
  const rs = d.recordCodes
    .map((id) => recs.get(id))
    .filter((r): r is DerivedRecord => !!r && (!q || (!!r.date && quarterOf(r.date) === q)));
  const plates = [...new Set(rs.map((r) => r.plate ?? ""))].filter(Boolean);
  const types = [...new Set(rs.map((r) => r.type))];
  const dates = [...new Set(rs.map((r) => r.date ?? ""))].filter(Boolean).sort();
  const devs = [...new Set(rs.map((r) => (r.vid && (vmap[r.vid]?.device as string)) || r.device).filter(Boolean))];
  const tr = [...new Set(rs.map((r) => r.vid && vmap[r.vid]?.transporter).filter(Boolean))];
  return {
    plates,
    title: `Delivery note · ${plates.join(", ") || "Unmatched"}`,
    line: [
      types.join(" / "),
      dates.length ? (dates.length > 1 ? `${dates[0]} – ${dates[dates.length - 1]}` : dates[0]) : "",
      tr.join(", "),
      devs.length ? `Device ${devs.join(", ")}` : "",
    ]
      .filter(Boolean)
      .join(" · "),
    file: `${q ? `${qLabel(q).replace(" ", "-")}_` : ""}${plates.slice(0, 4).join("_") || "unmatched"}${plates.length > 4 ? `_+${plates.length - 4}` : ""}_${dates[0] ?? ""}_${slug(types[0] ?? "Activity")}_Delivery-Note.jpg`,
  };
}

const PLATE_RX = /\b([A-Z]{2,4})[-\s]?(\d{2,4})\b/i;

/** Read record id, or plate + date, from an uploaded file's path (legacy dnotes.js:67-73 dnParse). */
export function dnParse(path: string): { recId?: string; plate?: string; date?: string; isDN?: boolean } {
  const segs = path.split(/[\/]/);
  const name = segs.pop() ?? "";
  const m0 = name.match(/^DN__([A-Za-z0-9_-]+?)__/);
  if (m0) return { recId: m0[1] };
  let plate = "";
  for (let i = segs.length - 1; i >= 0 && !plate; i--) {
    const m = segs[i].match(PLATE_RX);
    if (m) plate = (m[1] + m[2]).toUpperCase();
  }
  if (!plate) {
    const m = name.match(PLATE_RX);
    if (m && !/^(IMG|VID|PXL|DSC)$/i.test(m[1])) plate = (m[1] + m[2]).toUpperCase();
  }
  let date = "";
  for (let i = segs.length - 1; i >= 0 && !date; i--) {
    const m = segs[i].match(/(\d{1,2})[.-](\d{1,2})[.-](20\d\d)/);
    if (m) date = `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  }
  if (!date) {
    const m = name.match(/(20\d\d)-?(\d{2})-?(\d{2})/);
    if (m) date = `${m[1]}-${m[2]}-${m[3]}`;
  }
  return { plate, date, isDN: /delivery|service\s*form|\bDN\b/i.test(path) };
}

/** The submitted record on that vehicle nearest the date, within 10 days (legacy dnotes.js:74-76 dnMatch). */
export function dnMatch(
  records: {
    id: string;
    date?: string | null;
    status?: string | null;
    archived?: boolean | null;
    src?: string | null;
  }[],
  date: string,
) {
  if (!date) return null;
  const t = Date.parse(`${date}T00:00:00Z`);
  return (
    records
      .filter((r) => r.status === "Submitted" && r.date && !r.archived)
      .map((r) => ({ r, d: Math.abs(Date.parse(`${r.date}T00:00:00Z`) - t) / 864e5 }))
      .filter((x) => x.d <= 10)
      .sort((a, b) => a.d - b.d || (a.r.src === "Job Tracker" ? -1 : 1))[0]?.r ?? null
  );
}

/**
 * The billing pack: per quarter, the billable vehicles. Services are one claim per vehicle per quarter (see dnClaims),
 * installations are the submitted installation records of the quarter; "both" lists the two together, sorted by plate.
 */
export function billingQuarters(act: BillingAct, records: DerivedRecord[], vmap: Record<string, DerivedVehicle>) {
  const tag = (rs: PackRow[], activity: BillingActivity) => rs.map((r) => ({ ...r, activity }));
  const svc = act === "installations" ? [] : dnClaims(records, vmap);
  const inst = act === "services" ? [] : dnQuarters("inst", records, vmap);
  const qs = [...new Set([...svc.map((x) => x.q), ...inst.map((x) => x.q)])].sort((a, b) => b.localeCompare(a));
  return qs.map((q) => ({
    q,
    rs: [
      ...tag(svc.find((x) => x.q === q)?.rs ?? [], "Service"),
      ...tag(inst.find((x) => x.q === q)?.rs ?? [], "Installation"),
    ].sort((a, b) => a.plate.localeCompare(b.plate) || (a.activity ?? "").localeCompare(b.activity ?? "")),
  }));
}

/** The key a billed stamp is kept under: one per vehicle and activity within a quarter. */
export const stampKey = (r: { vid: string; activity?: BillingActivity }) => `${r.activity ?? "Service"}:${r.vid}`;
export type BillingStamps = Record<string, Record<string, { at: string; by: string }>>;
