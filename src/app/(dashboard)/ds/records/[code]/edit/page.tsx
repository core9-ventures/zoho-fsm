import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { RecordForm } from "@/app/(dashboard)/ds/records/_components/record-form";
import { PageHeader } from "@/components/ds/domain/widgets";
import { requireUser } from "@/lib/ds/auth";
import { loadFleet } from "@/modules/ds/fleet";
import { recordFormProps } from "@/modules/ds/records/records.form";

export const metadata: Metadata = { title: "Edit record" };

export default async function EditRecordPage({ params }: { params: Promise<{ code: string }> }) {
  const code = decodeURIComponent((await params).code);
  const user = await requireUser();
  const fleet = await loadFleet(user);
  const props = await recordFormProps(user, fleet, code);
  if (!props) notFound();
  const v = fleet.vmap[props.initial.vid];
  const extra = fleet.recordExtra.get(code);
  return (
    <div className="space-y-4">
      <p className="text-muted-foreground text-xs">
        <Link href={`/ds/records/${encodeURIComponent(code)}`} className="hover:underline">
          Back to the record
        </Link>
      </p>
      <PageHeader eyebrow={props.initial.type} title={v ? v.plate : "Record"} />
      {extra?.needsVerify && extra.status !== "Submitted" && (
        <div className="rounded-lg border border-amber-500 bg-amber-500/10 p-3 text-sm">
          <b>Drafted by the chatbot. Please verify.</b> Check the vehicle, activity, date and device against the
          message, add the photos and signatures, then submit.
          {extra.chatText && (
            <p className="text-muted-foreground mt-1 text-xs whitespace-pre-wrap">“{extra.chatText}”</p>
          )}
        </div>
      )}
      <RecordForm {...props} />
    </div>
  );
}
