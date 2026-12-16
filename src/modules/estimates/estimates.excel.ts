import "server-only";
import { estimateListWhere } from "./estimates.service";
import { ESTIMATE_STATUS_LABEL, type EstimateListQuery } from "./estimates.schema";
import type { AppDb } from "@/lib/db";
import { BadRequestError } from "@/lib/errors";
import { buildWorkbook, EXPORT_MAX_ROWS } from "@/lib/excel";
import { formatIn } from "@/lib/tz";
import { dateRangeWhere } from "@/lib/date-range";

export const estimatesExcel = {
  /**
   * The estimates as an Excel file. Export only: numbers, totals and tax are calculated by the system, so an estimate
   * is never created from a file.
   */
  async export(db: AppDb, q: Pick<EstimateListQuery, "search" | "status" | "from" | "to">): Promise<Buffer> {
    const tz = (await db.company.findFirst({ select: { timeZone: true } }))?.timeZone ?? "UTC";
    const rows = await db.estimate.findMany({
      where: { AND: [estimateListWhere(q), await dateRangeWhere(db, q, "createdAt")] },
      orderBy: { createdAt: "desc" },
      take: EXPORT_MAX_ROWS + 1,
      select: {
        number: true,
        status: true,
        subTotal: true,
        tax: true,
        discount: true,
        total: true,
        validUntil: true,
        createdAt: true,
        customer: { select: { name: true } },
        address: { select: { label: true, addressLine: true } },
        request: { select: { number: true } },
      },
    });
    if (rows.length > EXPORT_MAX_ROWS) {
      throw new BadRequestError(`More than ${EXPORT_MAX_ROWS} estimates match. Narrow the filters and export again.`);
    }
    return buildWorkbook({
      name: "Estimates",
      headers: ["Estimate No", "Customer", "Site", "Request No", "Status", "Valid Until", "Sub Total", "Tax", "Discount", "Total", "Created At"],
      widths: [16, 28, 32, 14, 12, 14, 14, 12, 12, 14, 18],
      rows: rows.map((e) => [
        e.number,
        e.customer.name,
        e.address ? (e.address.label ? `${e.address.label} — ${e.address.addressLine}` : e.address.addressLine) : "",
        e.request?.number ?? "",
        ESTIMATE_STATUS_LABEL[e.status],
        e.validUntil ? e.validUntil.toISOString().slice(0, 10) : "",
        Number(e.subTotal),
        Number(e.tax),
        Number(e.discount),
        Number(e.total),
        formatIn(e.createdAt, tz, "yyyy-MM-dd HH:mm"),
      ]),
    });
  },
};
