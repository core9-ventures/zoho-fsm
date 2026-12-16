import "server-only";
import { workOrderListWhere } from "./work-orders.service";
import type { WorkOrderListQuery } from "./work-orders.schema";
import type { AppDb } from "@/lib/db";
import { BadRequestError } from "@/lib/errors";
import { buildWorkbook, EXPORT_MAX_ROWS } from "@/lib/excel";
import { OPEN_WORK_ORDER_STATUSES, PRIORITY_LABEL, WORK_ORDER_STATUS_LABEL } from "@/lib/statuses";
import { formatIn } from "@/lib/tz";
import { dateRangeWhere } from "@/lib/date-range";

export const workOrdersExcel = {
  /**
   * The work orders as an Excel file, for reports and hand-over. Export only: a work order is created through the
   * dispatch rules (numbering, appointments, checklists), so there is no import.
   */
  async export(
    db: AppDb,
    q: Pick<WorkOrderListQuery, "search" | "status" | "priority" | "customerId" | "sortBy" | "sortDir" | "from" | "to">,
  ): Promise<Buffer> {
    const tz = (await db.company.findFirst({ select: { timeZone: true } }))?.timeZone ?? "UTC";
    const rows = await db.workOrder.findMany({
      where: { AND: [workOrderListWhere(q), await dateRangeWhere(db, q, "createdAt")] },
      orderBy: q.sortBy === "dueDate" ? [{ dueDate: { sort: q.sortDir, nulls: "last" } }, { createdAt: "desc" }] : [{ [q.sortBy]: q.sortDir }],
      take: EXPORT_MAX_ROWS + 1,
      select: {
        number: true,
        title: true,
        status: true,
        priority: true,
        zohoTicket: true,
        purchaseOrder: true,
        dueDate: true,
        completedAt: true,
        createdAt: true,
        customer: { select: { name: true } },
        address: { select: { label: true, addressLine: true } },
        asset: { select: { name: true } },
      },
    });
    if (rows.length > EXPORT_MAX_ROWS) {
      throw new BadRequestError(`More than ${EXPORT_MAX_ROWS} work orders match. Narrow the filters and export again.`);
    }
    const now = new Date();
    const when = (d: Date | null) => (d ? formatIn(d, tz, "yyyy-MM-dd HH:mm") : "");
    return buildWorkbook({
      name: "Work orders",
      headers: ["Work Order No", "Title", "Customer", "Site", "Asset", "Status", "Priority", "Zoho Ticket", "Purchase Order", "Due", "Completed", "Overdue", "Created At"],
      widths: [16, 36, 26, 32, 26, 14, 10, 16, 16, 18, 18, 10, 18],
      textColumns: [7, 8],
      rows: rows.map((w) => [
        w.number,
        w.title,
        w.customer.name,
        w.address ? (w.address.label ? `${w.address.label} — ${w.address.addressLine}` : w.address.addressLine) : "",
        w.asset?.name ?? "",
        WORK_ORDER_STATUS_LABEL[w.status],
        PRIORITY_LABEL[w.priority],
        w.zohoTicket ?? "",
        w.purchaseOrder ?? "",
        when(w.dueDate),
        when(w.completedAt),
        w.dueDate && w.dueDate < now && OPEN_WORK_ORDER_STATUSES.includes(w.status) ? "Yes" : "",
        when(w.createdAt),
      ]),
    });
  },
};
