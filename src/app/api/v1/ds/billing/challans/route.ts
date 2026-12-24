import { route } from "@/lib/ds/api";
import { canSeeBilling } from "@/lib/ds/permissions";
import { BILLING_ACTS, challanPdf, type BillingAct } from "@/modules/ds/dnotes";

/**
 * GET /api/v1/billing/challans?q=2026-Q4&act=services&open=1 — every attached delivery challan of the billing pack's
 * vehicles in one PDF, in the list's order, the plate printed on each page (Core9 admins).
 */
export const GET = route({ access: canSeeBilling }, async ({ user, req }) => {
  const sp = req.nextUrl.searchParams;
  const act = (sp.get("act") ?? "") in BILLING_ACTS ? (sp.get("act") as BillingAct) : "services";
  const pdf = await challanPdf(user, act, sp.get("q") ?? "", sp.get("open") === "1");
  return new Response(new Uint8Array(pdf.data), {
    headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${pdf.name}"` },
  });
});
