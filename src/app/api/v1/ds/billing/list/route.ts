import { route } from "@/lib/ds/api";
import { canSeeBilling } from "@/lib/ds/permissions";
import { formatDay } from "@/lib/ds/format";
import { BILLING_ACTS, billingPack, qLabel, type BillingAct } from "@/modules/ds/dnotes";
import { toXlsx } from "@/modules/ds/reports";

/**
 * GET /api/v1/billing/list?q=2026-Q4&act=services&open=1 — the billing pack's vehicle list as Excel (Core9 admins).
 * One row per billable vehicle, with a total count under the list.
 */
export const GET = route({ access: canSeeBilling }, async ({ user, req }) => {
  const sp = req.nextUrl.searchParams;
  const act = (sp.get("act") ?? "") in BILLING_ACTS ? (sp.get("act") as BillingAct) : "services";
  const { rows, quarter } = await billingPack(user, act, sp.get("q") ?? undefined, sp.get("open") === "1");
  const head = [
    "Plate",
    "Fleet",
    "Transporter",
    "Activity",
    "Visit date(s)",
    "Device serial",
    "Delivery challan",
    "Billed on",
  ];
  const body = rows.map((r) => [
    r.plate,
    r.fleet,
    r.transporter,
    r.activity ?? "Service",
    r.visits
      .split(", ")
      .map((d) => formatDay(d))
      .join(", "),
    r.device,
    r.notes.length ? "Attached" : "Missing",
    r.billed ? formatDay(r.billed.at) : "",
  ]);
  const buf = await toXlsx(`Billing ${qLabel(quarter)}`, head, [
    ...body,
    [],
    ["Total vehicles", rows.length, "", "", "", "", `${rows.filter((r) => r.notes.length).length} with a challan`, ""],
  ]);
  return new Response(new Uint8Array(buf), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${qLabel(quarter).replace(" ", "-")}_Billable-Vehicles.xlsx"`,
    },
  });
});
