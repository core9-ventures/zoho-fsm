import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { sp, type SP } from "@/components/ds/domain/list-tools";
import { RecordForm } from "@/app/(dashboard)/ds/records/_components/record-form";
import { PageHeader } from "@/components/ds/domain/widgets";
import { requireUser } from "@/lib/ds/auth";
import { canWriteRecords } from "@/lib/ds/permissions";
import { ALL_TYPES } from "@/modules/ds/fleet/derive";
import { loadFleet } from "@/modules/ds/fleet";
import { recordFormProps } from "@/modules/ds/records/records.form";

export const metadata: Metadata = { title: "New record" };

/** New record; ?vid=&type= pre-fill it (legacy "Log service" / "Install device" buttons). */
export default async function NewRecordPage({ searchParams }: { searchParams: Promise<SP> }) {
  const params = await searchParams;
  const user = await requireUser();
  if (!canWriteRecords(user)) redirect("/ds/dashboard");
  const fleet = await loadFleet(user);
  const type = sp(params, "type");
  const vid = sp(params, "vid");
  // Pre-fill from the URL ("Log service" buttons and the message parser).
  const day = sp(params, "date");
  const props = await recordFormProps(user, fleet, null, {
    ...(ALL_TYPES.includes(type) ? { type } : {}),
    ...(vid && fleet.vmap[vid] ? { vid } : {}),
    ...(/^\d{4}-\d{2}-\d{2}$/.test(day) ? { date: day } : {}),
    ...(sp(params, "time") ? { time: sp(params, "time").slice(0, 5) } : {}),
    ...(sp(params, "device") ? { device: sp(params, "device").slice(0, 40) } : {}),
    ...(sp(params, "location") ? { location: sp(params, "location").slice(0, 100) } : {}),
    ...(sp(params, "tech") ? { techName: sp(params, "tech").slice(0, 100) } : {}),
    ...(sp(params, "notes") ? { notes: sp(params, "notes").slice(0, 2000) } : {}),
  });
  return (
    <div className="space-y-4">
      <PageHeader eyebrow="Field work" title="New record" />
      <RecordForm {...props!} />
    </div>
  );
}
