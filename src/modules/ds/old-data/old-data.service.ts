import "server-only";
import { dbFor, type CurrentUser } from "@/lib/ds/auth";
import { loadFleet } from "@/modules/ds/fleet";

/**
 * What came over from the old service portal for one client, and what is still missing in it. Rows moved in carry
 * `importedAt` (devices: their old id); nothing is guessed or changed here.
 */
export type Gap = {
  key: string;
  label: string;
  /** One plain line: why it matters or what to do. */
  hint: string;
  count: number;
  /** Opens the pictures themselves instead of a list of rows. */
  href?: string;
  rows?: { id: string; href: string; title: string; note: string }[];
};

const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : "no date");

export async function oldData(user: CurrentUser) {
  const db = dbFor(user);
  const fleet = await loadFleet(user);
  const old = { importedAt: { not: null } };
  const photo = { ...old, kind: "PHOTO" as const };
  const pictures = "/ds/pictures?show=old";

  const [vehicles, visits, files, devices, tickets, invoices, first, unlabelled, waiting, broken] = await Promise.all([
    db.vehicle.findMany({
      where: { ...old, archived: false },
      select: { id: true, code: true, plate: true, fleet: true, transporter: true },
      orderBy: { plate: "asc" },
    }),
    db.serviceRecord.findMany({
      where: { ...old, archived: false, voided: false },
      select: { id: true, code: true, plate: true, vid: true, type: true, date: true, links: true },
      orderBy: { date: "desc" },
    }),
    db.attachment.findMany({ where: { ...old, entityType: "RECORD" }, select: { entityId: true, kind: true } }),
    db.device.count({ where: { legacyId: { not: null } } }),
    db.ticket.count({ where: old }),
    db.invoice.count({ where: old }),
    db.serviceRecord.aggregate({ where: old, _max: { importedAt: true } }),
    db.attachment.count({ where: { ...photo, entityType: "RECORD", OR: [{ category: null }, { category: "" }] } }),
    db.attachment.count({ where: { ...photo, photoState: null, thumbKey: null } }),
    db.attachment.count({ where: { ...photo, photoState: { in: ["MISSING", "UNREADABLE"] } } }),
  ]);

  const withFile = new Set(files.map((f) => f.entityId));
  const linked = (r: (typeof visits)[number]) => Object.keys((r.links ?? {}) as object).length > 0;
  const visitRow = (r: (typeof visits)[number]) => ({
    id: r.id,
    href: `/ds/records/${encodeURIComponent(r.code)}`,
    title: r.plate || "No plate",
    note: `${r.type} · ${day(r.date)}`,
  });
  const vehicleRow = (v: (typeof vehicles)[number]) => ({
    id: v.id,
    href: `/ds/fleet/${encodeURIComponent(v.code)}`,
    title: v.plate,
    note: [v.fleet, v.transporter].filter(Boolean).join(" · ") || "Nothing filled in",
  });
  const visitGap = (key: string, label: string, hint: string, list: typeof visits): Gap => ({
    key,
    label,
    hint,
    count: list.length,
    rows: list.map(visitRow),
  });
  const vehicleGap = (key: string, label: string, hint: string, list: typeof vehicles): Gap => ({
    key,
    label,
    hint,
    count: list.length,
    rows: list.map(vehicleRow),
  });

  const gaps: Gap[] = [
    {
      key: "waiting",
      label: "Pictures waiting to be turned upright",
      hint: "Done by itself every hour, or as soon as one is opened.",
      count: waiting,
      href: pictures,
    },
    {
      key: "broken",
      label: "Pictures that cannot be shown",
      hint: "The file was not copied to the server, is damaged, or is in a format browsers do not open.",
      count: broken,
      href: "/ds/pictures?show=broken",
    },
    {
      key: "unlabelled",
      label: "Pictures without a label",
      hint: "Pick Before, After or another label under each picture.",
      count: unlabelled,
      href: `${pictures}&label=none`,
    },
    visitGap(
      "links",
      "Visits whose pictures are only a link",
      "These pictures are not stored here. Open the link, then add them to the visit.",
      visits.filter((r) => !withFile.has(r.id) && linked(r)),
    ),
    visitGap(
      "nopictures",
      "Visits without any picture",
      "The old portal had no picture or link for them.",
      visits.filter((r) => !withFile.has(r.id) && !linked(r)),
    ),
    visitGap(
      "novehicle",
      "Visits without a known vehicle",
      "The vehicle is not in the register, so the visit shows on no vehicle page.",
      visits.filter((r) => !r.vid || !fleet.vmap[r.vid]),
    ),
    visitGap(
      "nodate",
      "Visits without a date",
      "They are left out of every monthly and quarterly number.",
      visits.filter((r) => !r.date),
    ),
    vehicleGap(
      "notransporter",
      "Vehicles without a transporter",
      "Open the vehicle and press Edit.",
      vehicles.filter((v) => !v.transporter),
    ),
    vehicleGap(
      "nofleet",
      "Vehicles without a fleet",
      "Open the vehicle and press Edit.",
      vehicles.filter((v) => !v.fleet),
    ),
  ];

  return {
    lastImport: first._max.importedAt,
    moved: [
      { label: "Vehicles", value: vehicles.length, href: "/ds/fleet" },
      { label: "Visits", value: visits.length, href: "/ds/service?tab=records" },
      { label: "Pictures and files", value: files.length, href: pictures },
      { label: "Devices", value: devices, href: "/ds/devices" },
      { label: "Tampering cases", value: tickets, href: "/ds/service" },
      { label: "Invoices", value: invoices, href: undefined },
    ],
    gaps,
  };
}
