import { route } from "@/lib/ds/api";
import { canSeeBilling } from "@/lib/ds/permissions";
import { invoicing, requirePhonePage } from "@/modules/ds/mobile";

/** GET /api/v1/ds/m/invoicing?q=2026-Q4&act=services&open=1 — the billing pack (files: /api/v1/ds/billing/list, /challans). */
export const GET = route({ access: canSeeBilling }, async ({ user, req }) => {
  await requirePhonePage(user, "invoicing");
  return invoicing(user, req.nextUrl.searchParams);
});
