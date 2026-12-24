import { redirect } from "next/navigation";
import { sp, type SP } from "@/components/ds/domain/list-tools";

/** The old "Quarter packs & delivery notes" page is now the Invoicing page (the billing pack). */
export default async function DeliveryNotesPage({ searchParams }: { searchParams: Promise<SP> }) {
  const params = await searchParams;
  const q = sp(params, "q");
  const act = sp(params, "act");
  const qs = new URLSearchParams();
  if (q) qs.set("q", q);
  if (act === "inst") qs.set("act", "installations");
  redirect(`/ds/invoicing${qs.size ? `?${qs}` : ""}`);
}
