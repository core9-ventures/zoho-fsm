import "server-only";
import type { RecordFormProps } from "@/app/(dashboard)/ds/records/_components/record-form";
import { dbFor, type CurrentUser } from "@/lib/ds/auth";
import { deviceOwnerOptions } from "@/lib/ds/clients";
import { can, canWriteRecords, isPortalAdmin } from "@/lib/ds/permissions";
import { todayIn } from "@/lib/ds/tz";
import { formatIn } from "@/lib/tz";
import type { Fleet } from "@/modules/ds/fleet";
import { toDsKind } from "./records.kind";
import type { RecordInput } from "./records.schema";
import { isFieldTech, trackOf } from "./records.track";

/** Everything the record form needs, scoped to the person's transporters. */
export async function recordFormProps(
  user: CurrentUser,
  fleet: Fleet,
  code: string | null,
  defaults: Partial<RecordInput> = {},
) {
  const db = dbFor(user);
  const staff = await db.staffName.findMany({ select: { name: true }, orderBy: { name: "asc" } });
  const vehicles = fleet.fVehicles.map((v) => ({
    id: v.id,
    plate: v.plate,
    transporter: v.transporter ?? "",
    servicedQ: !!v.servicedQ,
    hw: Object.fromEntries(
      Object.entries(v.hw ?? {})
        .filter(([, on]) => !!on)
        .map(([k]) => [k, true]),
    ),
  }));
  const devices = fleet.devices.map((d) => ({
    serial: d.serial,
    stage: d.stage ?? "",
    vid: d.vid ?? "",
    owner: /core9/i.test(String(d.ownership ?? "")) ? "Core9" : "Client",
  }));
  const owners = deviceOwnerOptions(user.client);
  const perms = { write: canWriteRecords(user), approve: isPortalAdmin(user), pics: can(user, "pics") };

  const me = { id: user.id, customer: user.client.id, customerName: user.client.shortName ?? user.client.name };

  if (!code) {
    const initial: RecordInput = {
      type: "Service",
      vid: "",
      date: todayIn(user.client.timeZone),
      time: "",
      status: "Draft",
      // A technician logs their own visit; the office picks whose it was.
      techName: isFieldTech(user) ? user.fullName : "",
      po: "",
      device: "",
      newDevice: "",
      deviceOwner: "",
      removeTo: "",
      leaving: false,
      tampering: [],
      checks: {},
      hwCheck: {},
      notes: "",
      location: "",
      gps: null,
      sig: null,
      ...defaults,
    };
    return {
      code: null,
      initial,
      vehicles,
      devices,
      owners,
      staff: staff.map((s) => s.name),
      evidence: [],
      visit: { tech: isFieldTech(user), startedAt: null },
      state: { status: "Draft", locked: false, correction: null, archived: false, submitted: false },
      perms,
      me,
    } satisfies RecordFormProps;
  }

  const r = await db.serviceRecord.findFirst({ where: { code } });
  if (!r || (r.vid && !fleet.vOk(r.vid))) return null;
  const files = await db.attachment.findMany({
    where: { entityType: "RECORD", entityId: r.id },
    select: { id: true, kind: true, category: true, slot: true, fileName: true },
    orderBy: { createdAt: "asc" },
  });
  const evidence = files.map((f) => ({ ...f, kind: toDsKind(f.kind) }));
  const sig = (r.sig ?? null) as RecordInput["sig"];
  const startedAt = trackOf(r.extra).start?.at;
  const initial: RecordInput = {
    type: r.type,
    vid: r.vid ?? "",
    date: r.date ? r.date.toISOString().slice(0, 10) : todayIn(user.client.timeZone),
    time: r.time ?? "",
    status: (["Draft", "Scheduled", "In progress"].includes(r.status) ? r.status : "Draft") as RecordInput["status"],
    techName: r.techName ?? "",
    po: r.po ?? "",
    device: r.device ?? "",
    newDevice: r.newDevice ?? "",
    deviceOwner: ((r.extra ?? {}) as { deviceOwner?: string }).deviceOwner ?? "",
    removeTo: r.removeTo ?? "",
    leaving: r.leaving,
    tampering: r.tampering,
    checks: (r.checks ?? {}) as Record<string, boolean>,
    hwCheck: (r.hwCheck ?? {}) as RecordInput["hwCheck"],
    notes: r.notes ?? "",
    location: r.location ?? "",
    gps: (r.gps ?? null) as RecordInput["gps"],
    sig,
  };
  return {
    code: r.code,
    initial,
    vehicles,
    devices,
    owners,
    staff: staff.map((s) => s.name),
    evidence,
    visit: { tech: isFieldTech(user), startedAt: startedAt ? formatIn(new Date(startedAt), user.client.timeZone, "HH:mm, d MMM") : null },
    state: {
      status: r.status,
      locked: r.locked,
      correction: (r.correction ?? null) as { reason?: string } | null,
      archived: r.archived,
      submitted: !!r.submittedAt || r.status === "Submitted",
    },
    perms,
    me,
  } satisfies RecordFormProps;
}
