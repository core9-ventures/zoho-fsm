import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { PasteReader } from "@/app/(dashboard)/ds/records/_components/paste-reader";
import { PageHeader } from "@/components/ds/domain/widgets";
import { requireUser } from "@/lib/ds/auth";
import { canWriteRecords } from "@/lib/ds/permissions";
import { ScreenWidgets } from "@/components/overview/screen-widgets";

export const metadata: Metadata = { title: "Paste a field message" };

export default async function PastePage() {
  const user = await requireUser();
  if (!canWriteRecords(user)) redirect("/ds/dashboard");
  return (
    <div className="space-y-4">
      <PageHeader eyebrow="Field work" title="Paste a field message" />
      <PasteReader />
      <ScreenWidgets />
    </div>
  );
}
