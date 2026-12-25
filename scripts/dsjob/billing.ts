/**
 * ds-job import, last part: attachments (and their files), invoices and lines, delivery notes, boards, datasets,
 * the audit trail, login log and access requests. Runs after importCore and importRecords (customers and users are
 * mapped by then). Every row keeps its ds-job id.
 */
import { copyFile, mkdir, stat } from "node:fs/promises";
import path from "node:path";
import { $Enums, Prisma } from "@prisma/client";
import { labelFromName } from "../../src/lib/ds/photo-label";
import { chunks, clientRows, customerOf, rows, stamps, syncById, wanted, type Ctx } from "./context";
import { prepareAll } from "./photos";

type Stamps = { createdAt: Date; updatedAt: Date; deletedAt: Date | null; createdById: string | null; updatedById: string | null };
type Owned = Stamps & { id: string; clientId: string };
type Num = Prisma.Decimal | string | number;

/** Decimals from raw SQL come back as Prisma.Decimal (or text): hand them on as Prisma.Decimal. */
const dec = (v: Num | null | undefined) => new Prisma.Decimal(v ?? 0);
/** Nullable Json columns: SQL null must be Prisma.JsonNull. */
const json = (v: unknown) => (v === null || v === undefined ? Prisma.JsonNull : (v as Prisma.InputJsonValue));

// ---------------------------------------------------------------------------------------------------------------
// 1. Attachments

type SrcAttachment = Owned & {
  entityType: string;
  entityId: string;
  fileName: string;
  storageKey: string;
  thumbKey: string | null;
  contentType: string | null;
  sizeBytes: number | null;
  kind: string;
  category: string | null;
  latitude: number | null;
  longitude: number | null;
};

/** ds-job writes image | video | doc (from the content type); audio and signature are mapped in case they appear. */
function attachmentKind(kind: string, contentType: string | null): $Enums.AttachmentKind {
  const k = (kind ?? "").toLowerCase();
  const type = (contentType ?? "").toLowerCase();
  if (k === "signature") return "SIGNATURE";
  if (k === "audio" || type.startsWith("audio/")) return "AUDIO";
  if (k === "video" || type.startsWith("video/")) return "VIDEO";
  if (k === "photo" || k === "image") return "PHOTO";
  return "DOCUMENT";
}

async function importAttachments(ctx: Ctx): Promise<SrcAttachment[]> {
  const src = await clientRows<SrcAttachment>(ctx, "Attachment");
  const data: Record<string, unknown>[] = [];
  const moved: SrcAttachment[] = [];
  // Photos FSM has straightened already keep FSM's file; a label given in FSM is kept too.
  const mine = new Map<string, { storageKey: string; thumbKey: string | null; contentType: string | null; sizeBytes: number | null; fileName: string; category: string | null }>();
  for (const part of chunks(src.map((a) => a.id), 1000))
    for (const m of await ctx.dst.attachment.findMany({
      where: { id: { in: part } },
      select: { id: true, storageKey: true, thumbKey: true, contentType: true, sizeBytes: true, fileName: true, category: true },
    }))
      mine.set(m.id, m);
  for (const a of src) {
    const customerId = customerOf(ctx, "Attachment", a.clientId, `attachment ${a.id}`);
    if (!customerId) {
      ctx.report.count("Attachment", "skip");
      continue;
    }
    const fsm = mine.get(a.id);
    const straightened = !!fsm && fsm.storageKey !== a.storageKey;
    const kind = attachmentKind(a.kind, a.contentType);
    // The old portal's preview is not used for photos: FSM makes its own when it turns the photo upright.
    const original = kind === "PHOTO" ? { ...a, thumbKey: null } : a;
    if (!straightened) moved.push(original);
    const file = straightened ? fsm : original;
    data.push({
      id: a.id,
      companyId: ctx.companyId,
      customerId,
      entityType: a.entityType,
      entityId: a.entityId,
      fileName: file.fileName,
      storageKey: file.storageKey,
      thumbKey: file.thumbKey,
      contentType: file.contentType,
      sizeBytes: file.sizeBytes,
      kind,
      // No label in the old portal: the file name often says it ("..._after.jpg").
      category: a.category?.trim() || fsm?.category || (a.entityType === "RECORD" ? labelFromName(a.fileName) : null),
      importedAt: ctx.importedAt,
      latitude: a.latitude,
      longitude: a.longitude,
      ...stamps(ctx, a),
    });
  }
  await syncById(ctx, "Attachment", ctx.dst.attachment, data);
  return moved;
}

// ---------------------------------------------------------------------------------------------------------------
// 2. Files

const sizeOf = async (file: string) => {
  try {
    const s = await stat(file);
    return s.isFile() ? s.size : null;
  } catch {
    return null;
  }
};

/** The full path of a key under a folder, or null when the key would leave it. */
function inside(root: string, key: string): string | null {
  const base = path.resolve(root);
  const full = path.resolve(base, key);
  return full.startsWith(base + path.sep) ? full : null;
}

async function copyFiles(ctx: Ctx, attachments: SrcAttachment[]) {
  if (!ctx.srcUploadDir) {
    console.log("Files: not checked (DSJOB_UPLOAD_DIR is not set); copy ds-job's uploads folder by hand, keys are kept.");
    return;
  }
  const keys = new Set<string>();
  for (const a of attachments) {
    if (a.storageKey) keys.add(a.storageKey);
    if (a.thumbKey) keys.add(a.thumbKey);
  }
  const missing = new Map<string, number>(); // folder → files missing in it
  for (const key of keys) {
    const from = inside(ctx.srcUploadDir, key);
    const to = inside(ctx.dstUploadDir, key);
    if (!from || !to) {
      ctx.report.count("Files", "skip");
      ctx.report.problem("Files", `a key in "${path.posix.dirname(key.replace(/\\/g, "/"))}" points outside the upload folder`);
      continue;
    }
    const srcSize = await sizeOf(from);
    if (srcSize === null) {
      ctx.report.count("Files", "skip");
      const folder = path.posix.dirname(key.replace(/\\/g, "/"));
      missing.set(folder, (missing.get(folder) ?? 0) + 1);
      continue;
    }
    const dstSize = await sizeOf(to);
    if (dstSize === srcSize) {
      ctx.report.count("Files", "same");
      continue;
    }
    ctx.report.count("Files", dstSize === null ? "create" : "update");
    if (!ctx.write) continue;
    await mkdir(path.dirname(to), { recursive: true });
    await copyFile(from, to);
  }
  for (const [folder, n] of missing) ctx.report.problem("Files", `${n} file(s) missing in ds-job's uploads under "${folder}"`);
}

// ---------------------------------------------------------------------------------------------------------------
// 3. Invoices and 4. lines

type SrcInvoice = Owned & {
  no: string;
  kind: string | null;
  period: string | null;
  scope: string | null;
  subtotal: Num;
  tax: Num;
  total: Num;
  currency: string;
  status: string;
  historical: boolean;
  sent: string | null;
  note: string | null;
  pdfAttachmentId: string | null;
  extra: unknown;
};

const INVOICE_STATUS: Record<string, $Enums.InvoiceStatus> = { Draft: "DRAFT", Issued: "SENT", Paid: "PAID", Cancelled: "VOID" };

/** The calendar day of a timestamp (UTC), for @db.Date columns. */
const day = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));

async function importInvoices(ctx: Ctx): Promise<Set<string>> {
  const src = await clientRows<SrcInvoice>(ctx, "Invoice");
  const data: Record<string, unknown>[] = [];
  const moved = new Set<string>();
  for (const i of src) {
    const customerId = customerOf(ctx, "Invoice", i.clientId, `invoice ${i.id}`);
    if (!customerId) {
      ctx.report.count("Invoice", "skip");
      continue;
    }
    let status = INVOICE_STATUS[i.status];
    if (!status) {
      status = "DRAFT";
      ctx.report.problem("Invoice", `invoice ${i.id}: unknown status "${i.status}", moved as DRAFT`);
    }
    const total = dec(i.total);
    moved.add(i.id);
    data.push({
      id: i.id,
      companyId: ctx.companyId,
      number: `${i.clientId.toUpperCase()}-${i.no}`,
      workOrderId: null,
      customerId,
      status,
      subTotal: dec(i.subtotal),
      tax: dec(i.tax),
      total,
      // ds-job has no payments: a paid invoice is paid in full, so FSM does not show a balance due.
      amountPaid: status === "PAID" ? total : new Prisma.Decimal(0),
      issueDate: day(i.createdAt),
      notes: i.note,
      kind: i.kind,
      period: i.period,
      scope: i.scope,
      currency: i.currency,
      historical: i.historical,
      sent: i.sent,
      pdfAttachmentId: i.pdfAttachmentId,
      extra: (i.extra ?? {}) as Prisma.InputJsonValue,
      importedAt: ctx.importedAt,
      ...stamps(ctx, i),
    });
  }

  // FSM numbers are unique per company: a number already used by another FSM invoice would be skipped silently.
  const numbers = data.map((d) => d.number as string);
  if (numbers.length) {
    const taken = await ctx.dst.invoice.findMany({ where: { companyId: ctx.companyId, number: { in: numbers } }, select: { id: true, number: true } });
    const byNumber = new Map(taken.map((t) => [t.number, t.id]));
    for (const d of data) {
      const other = byNumber.get(d.number as string);
      if (other && other !== d.id) ctx.report.clash("Invoice", `invoice ${d.id}: its number is already used by FSM invoice ${other}; it will not be created`);
    }
  }

  await syncById(ctx, "Invoice", ctx.dst.invoice, data);
  return moved;
}

type SrcInvoiceLine = Owned & {
  invoiceId: string;
  recordCode: string | null;
  date: Date | null;
  plate: string | null;
  transporter: string | null;
  fleet: string | null;
  type: string | null;
  label: string | null;
  qty: Num;
  rate: Num;
  amount: Num;
};

async function importInvoiceLines(ctx: Ctx, invoices: Set<string>) {
  const src = await clientRows<SrcInvoiceLine>(ctx, "InvoiceLine");
  // sortOrder: position within the invoice by createdAt (then id, for lines made in the same moment).
  src.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id));
  const next = new Map<string, number>();
  const data: Record<string, unknown>[] = [];
  for (const l of src) {
    if (!invoices.has(l.invoiceId)) {
      ctx.report.count("InvoiceLine", "skip");
      ctx.report.problem("InvoiceLine", `line ${l.id}: its invoice ${l.invoiceId} was not moved`);
      continue;
    }
    const sortOrder = next.get(l.invoiceId) ?? 0;
    next.set(l.invoiceId, sortOrder + 1);
    data.push({
      id: l.id,
      companyId: ctx.companyId,
      invoiceId: l.invoiceId,
      description: l.label ?? l.type ?? "",
      qty: dec(l.qty),
      unitPrice: dec(l.rate),
      lineTotal: dec(l.amount),
      sortOrder,
      recordCode: l.recordCode,
      date: l.date,
      plate: l.plate,
      transporter: l.transporter,
      fleet: l.fleet,
      type: l.type,
      ...stamps(ctx, l),
    });
  }
  await syncById(ctx, "InvoiceLine", ctx.dst.invoiceLine, data);
}

// ---------------------------------------------------------------------------------------------------------------
// 5. Delivery notes, boards, datasets (columns 1:1 plus company and customer)

type SrcDeliveryNote = Owned & {
  code: string;
  attachmentId: string;
  recordCodes: string[];
  vids: string[];
  files: string[];
  width: number | null;
  height: number | null;
  kind: string;
  byName: string | null;
};
type SrcBoard = Owned & { code: string; name: string; ownerId: string | null; widgets: unknown };
type SrcDataset = Owned & { name: string; file: string | null; cols: unknown; rows: unknown; rowCount: number };

async function importOwned<T extends Owned>(ctx: Ctx, table: string, delegate: unknown, map: (r: T) => Record<string, unknown>) {
  const src = await clientRows<T>(ctx, table);
  const data: Record<string, unknown>[] = [];
  for (const r of src) {
    const customerId = customerOf(ctx, table, r.clientId, `${table} ${r.id}`);
    if (!customerId) {
      ctx.report.count(table, "skip");
      continue;
    }
    data.push({ id: r.id, companyId: ctx.companyId, customerId, ...map(r), ...stamps(ctx, r) });
  }
  await syncById(ctx, table, delegate, data);
}

// ---------------------------------------------------------------------------------------------------------------
// 6. Audit trail, 7. login log and access requests

type SrcAudit = {
  id: string;
  clientId: string | null;
  entityType: string;
  entityId: string;
  action: string;
  label: string | null;
  reason: string | null;
  changes: unknown;
  before: unknown;
  after: unknown;
  userId: string | null;
  byName: string | null;
  device: string | null;
  createdAt: Date;
};

async function importAudit(ctx: Ctx) {
  const src = await rows<SrcAudit>(ctx, "AuditLog", `ORDER BY "createdAt" ASC`);
  const data: Record<string, unknown>[] = [];
  for (const a of src) {
    let customerId: string | null = null;
    if (a.clientId) {
      if (!wanted(ctx, a.clientId)) continue;
      customerId = customerOf(ctx, "AuditLog", a.clientId, `audit entry ${a.id}`);
      if (!customerId) {
        ctx.report.count("AuditLog", "skip");
        continue;
      }
    }
    data.push({
      id: a.id,
      companyId: ctx.companyId,
      customerId,
      entityType: a.entityType,
      entityId: a.entityId,
      action: a.action,
      label: a.label,
      reason: a.reason,
      changes: json(a.changes),
      before: json(a.before),
      after: json(a.after),
      userId: a.userId ? (ctx.users.get(a.userId) ?? null) : null,
      byName: a.byName,
      device: a.device,
      createdAt: a.createdAt,
    });
  }
  await syncById(ctx, "AuditLog", ctx.dst.auditLog, data, false);
}

type SrcLogin = { id: string; at: Date; username: string; ip: string | null; ok: boolean; note: string | null };
type SrcAccess = {
  id: string;
  email: string;
  name: string | null;
  note: string | null;
  status: string;
  decidedAt: Date | null;
  decidedBy: string | null;
  createdAt: Date;
  updatedAt: Date;
};

async function importLogins(ctx: Ctx) {
  const src = await rows<SrcLogin>(ctx, "LoginLog", `ORDER BY "at" ASC`);
  const data = src.map((l) => ({ id: l.id, companyId: ctx.companyId, at: l.at, username: l.username, ip: l.ip, ok: l.ok, note: l.note }));
  await syncById(ctx, "LoginLog", ctx.dst.loginLog, data, false);
}

async function importAccessRequests(ctx: Ctx) {
  const src = await rows<SrcAccess>(ctx, "AccessRequest", `ORDER BY "createdAt" ASC`);
  const data = src.map((r) => ({
    id: r.id,
    companyId: ctx.companyId,
    email: r.email,
    name: r.name,
    note: r.note,
    status: r.status,
    decidedAt: r.decidedAt,
    decidedBy: r.decidedBy,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  }));
  // (companyId, email) is unique in FSM: a request for the same address under another id would be skipped silently.
  if (data.length) {
    const taken = await ctx.dst.accessRequest.findMany({
      where: { companyId: ctx.companyId, email: { in: data.map((d) => d.email) } },
      select: { id: true, email: true },
    });
    const byEmail = new Map(taken.map((t) => [t.email, t.id]));
    for (const d of data) {
      const other = byEmail.get(d.email);
      if (other && other !== d.id) ctx.report.clash("AccessRequest", `request ${d.id}: FSM already has a request for the same address (${other}); it will not be created`);
    }
  }
  await syncById(ctx, "AccessRequest", ctx.dst.accessRequest, data);
}

// ---------------------------------------------------------------------------------------------------------------

export async function importBilling(ctx: Ctx): Promise<void> {
  const attachments = await importAttachments(ctx);
  await copyFiles(ctx, attachments);
  // Upright, compressed and with a preview. Without the files here the worker does it once they are on the server.
  if (ctx.write && ctx.srcUploadDir) await prepareAll(ctx.dst, ctx.dstUploadDir, { companyId: ctx.companyId });

  const invoices = await importInvoices(ctx);
  await importInvoiceLines(ctx, invoices);

  await importOwned<SrcDeliveryNote>(ctx, "DeliveryNote", ctx.dst.deliveryNote, (d) => ({
    code: d.code,
    attachmentId: d.attachmentId,
    recordCodes: d.recordCodes ?? [],
    vids: d.vids ?? [],
    files: d.files ?? [],
    width: d.width,
    height: d.height,
    kind: d.kind,
    byName: d.byName,
  }));
  await importOwned<SrcBoard>(ctx, "Board", ctx.dst.board, (b) => ({
    code: b.code,
    name: b.name,
    // A private screen belongs to a ds-job user id: point it at the FSM user. When the user was not moved the old id
    // is kept, so the screen stays private (nobody's) instead of turning into a shared one.
    ownerId: b.ownerId ? (ctx.users.get(b.ownerId) ?? b.ownerId) : null,
    widgets: (b.widgets ?? []) as Prisma.InputJsonValue,
  }));
  await importOwned<SrcDataset>(ctx, "Dataset", ctx.dst.dataset, (d) => ({
    name: d.name,
    file: d.file,
    cols: (d.cols ?? []) as Prisma.InputJsonValue,
    rows: (d.rows ?? []) as Prisma.InputJsonValue,
    rowCount: d.rowCount,
  }));

  await importAudit(ctx);
  await importLogins(ctx);
  await importAccessRequests(ctx);
}
