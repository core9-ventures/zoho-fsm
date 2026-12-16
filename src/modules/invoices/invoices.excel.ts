import "server-only";
import { invoiceListWhere } from "./invoices.service";
import { INVOICE_STATUS_LABEL, type InvoiceListQuery } from "./invoices.schema";
import type { AppDb } from "@/lib/db";
import { BadRequestError } from "@/lib/errors";
import { buildWorkbook, EXPORT_MAX_ROWS } from "@/lib/excel";
import { formatIn, todayIn } from "@/lib/tz";
import { dateOrNull } from "@/lib/validation";
import { dateRangeWhere } from "@/lib/date-range";

export const invoicesExcel = {
  /**
   * The invoices as an Excel file, for accounts. Export only: invoice numbers, totals and tax come from the system and
   * payments are recorded against the invoice, so an invoice is never created from a file.
   */
  async export(db: AppDb, q: Pick<InvoiceListQuery, "search" | "status" | "from" | "to">): Promise<Buffer> {
    const tz = (await db.company.findFirst({ select: { timeZone: true } }))?.timeZone ?? "UTC";
    const today = todayIn(tz);
    const rows = await db.invoice.findMany({
      where: { AND: [invoiceListWhere(q, dateOrNull(today)!), await dateRangeWhere(db, q, "issueDate", { dateOnly: true })] },
      orderBy: [{ createdAt: "desc" }],
      take: EXPORT_MAX_ROWS + 1,
      select: {
        number: true,
        status: true,
        subTotal: true,
        tax: true,
        discount: true,
        total: true,
        amountPaid: true,
        issueDate: true,
        dueDate: true,
        createdAt: true,
        customer: { select: { name: true } },
        workOrder: { select: { number: true } },
      },
    });
    if (rows.length > EXPORT_MAX_ROWS) {
      throw new BadRequestError(`More than ${EXPORT_MAX_ROWS} invoices match. Narrow the filters and export again.`);
    }
    const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : "");
    return buildWorkbook({
      name: "Invoices",
      headers: ["Invoice No", "Customer", "Work Order No", "Status", "Issue Date", "Due Date", "Sub Total", "Tax", "Discount", "Total", "Amount Paid", "Balance", "Created At"],
      widths: [16, 28, 16, 16, 12, 12, 14, 12, 12, 14, 14, 14, 18],
      rows: rows.map((i) => {
        const unpaid = i.status === "SENT" || i.status === "PARTIALLY_PAID";
        const status = unpaid && i.dueDate && day(i.dueDate) < today ? "OVERDUE" : i.status;
        return [
          i.number,
          i.customer.name,
          i.workOrder?.number ?? "",
          INVOICE_STATUS_LABEL[status],
          day(i.issueDate),
          day(i.dueDate),
          Number(i.subTotal),
          Number(i.tax),
          Number(i.discount),
          Number(i.total),
          Number(i.amountPaid),
          i.status === "VOID" ? 0 : Number(i.total) - Number(i.amountPaid),
          formatIn(i.createdAt, tz, "yyyy-MM-dd HH:mm"),
        ];
      }),
    });
  },
};
