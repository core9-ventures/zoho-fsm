import "server-only";
import { PDFDocument, rgb, StandardFonts, type PDFPage } from "pdf-lib";
import sharp from "sharp";
import { dbFor, type CurrentUser } from "@/lib/ds/auth";
import { withAuditNote, type AppDb } from "@/lib/ds/db";
import { BadRequestError, NotFoundError } from "@/lib/ds/errors";
import { readStoredFile } from "@/lib/ds/storage";
import { todayIn } from "@/lib/ds/tz";
import { loadFleet } from "@/modules/ds/fleet";
import { settings } from "@/modules/ds/invoicing";
import {
  billingQuarters,
  dnQuarters,
  notesByRecord,
  notesFor,
  qLabel,
  stampKey,
  type BillingAct,
  type BillingStamps,
  type DnAct,
  type Note,
} from "./dnotes.rules";

export async function loadNotes(db: AppDb): Promise<Note[]> {
  const rows = await db.deliveryNote.findMany({
    select: { code: true, attachmentId: true, recordCodes: true, vids: true, files: true },
  });
  return rows;
}

/** The pack for one quarter: rows (claims or activities) with their notes. */
export async function packFor(user: CurrentUser, act: DnAct) {
  const fleet = await loadFleet(user);
  const notes = await loadNotes(dbFor(user));
  const quarters = dnQuarters(act, fleet.fRecords, fleet.vmap);
  const byRec = notesByRecord(notes);
  return { fleet, notes, byRec, quarters };
}

const BILL_KEY = "billing_stamps";

/** Billed stamps: { "2026-Q4": { "Service:JW1234": { at, by } } }. */
export async function loadStamps(db: AppDb): Promise<BillingStamps> {
  return settings.get<BillingStamps>(db, BILL_KEY, {});
}

/**
 * The billing pack for one quarter: a row per billable vehicle with its delivery notes and billed stamp. `openOnly` keeps
 * the vehicles not yet stamped as billed.
 */
export async function billingPack(user: CurrentUser, act: BillingAct, q?: string, openOnly = false) {
  const fleet = await loadFleet(user);
  const db = dbFor(user);
  const [notes, stamps] = await Promise.all([loadNotes(db), loadStamps(db)]);
  const quarters = billingQuarters(act, fleet.fRecords, fleet.vmap);
  const cur = quarters.find((x) => x.q === q) ?? quarters[0];
  const byRec = notesByRecord(notes);
  const quarter = cur?.q ?? "";
  const all = (cur?.rs ?? []).map((r) => ({
    ...r,
    notes: notesFor(r, byRec),
    billed: stamps[quarter]?.[stampKey(r)] ?? null,
  }));
  const rows = openOnly ? all.filter((r) => !r.billed) : all;
  return { fleet, notes, quarters, quarter, rows, all };
}

/** Stamp the quarter's not-yet-billed vehicles as billed today (`only`: these stamp keys), or take the stamps of that quarter and activity off. */
export async function setBilled(user: CurrentUser, act: BillingAct, q: string, on: boolean, only?: ReadonlySet<string>) {
  const db = dbFor(user);
  const { rows, all, quarter } = await billingPack(user, act, q);
  if (!quarter || quarter !== q) throw new NotFoundError("Quarter", q);
  const stamps = await loadStamps(db);
  const mine = (stamps[q] ??= {});
  const at = todayIn(user.client.timeZone);
  const open = rows.filter((r) => !r.billed && (!only || only.has(stampKey(r))));
  if (on) {
    if (!open.length) throw new BadRequestError("Every vehicle in this list is already marked as billed.");
    for (const r of open) mine[stampKey(r)] = { at, by: user.fullName };
  } else for (const r of all) delete mine[stampKey(r)];
  if (!Object.keys(mine).length) delete stamps[q];
  await settings.set(
    db,
    user,
    BILL_KEY,
    stamps,
    on ? `Marked ${qLabel(q)} as billed` : `Cleared the billed stamp of ${qLabel(q)}`,
  );
  return { count: on ? open.length : all.length };
}

/** One PDF with every delivery challan of the listed vehicles, in list order, the plate printed on each page. */
export async function challanPdf(user: CurrentUser, act: BillingAct, q: string, openOnly: boolean) {
  const { rows, quarter } = await billingPack(user, act, q, openOnly);
  if (!quarter || quarter !== q) throw new NotFoundError("Quarter", q);
  const db = dbFor(user);
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.HelveticaBold);
  const small = await doc.embedFont(StandardFonts.Helvetica);
  const W = 595.28;
  const H = 841.89;
  const M = 28;
  const HEAD = 46;
  const listed = new Map(rows.map((r) => [r.plate, r]));
  const done = new Set<string>();
  const note = (page: PDFPage, text: string) =>
    page.drawText(text, { x: M, y: H - HEAD - 24, size: 11, font: small, color: rgb(0.7, 0.2, 0.1) });
  const head = (page: PDFPage, title: string, sub: string, n: number) => {
    page.drawText(title.slice(0, 60), { x: M, y: H - 30, size: 18, font, color: rgb(0.1, 0.1, 0.1) });
    page.drawText(sub.slice(0, 120), { x: M, y: H - 44, size: 8.5, font: small, color: rgb(0.35, 0.35, 0.35) });
    page.drawText(`${qLabel(q)} · ${n}`, {
      x: W - M - 90,
      y: H - 30,
      size: 9,
      font: small,
      color: rgb(0.35, 0.35, 0.35),
    });
  };
  let pages = 0;
  for (const row of rows) {
    for (const n of row.notes) {
      if (done.has(n.code)) continue;
      done.add(n.code);
      // Every listed vehicle this scan is linked to, the first one in list order first.
      const plates = [...new Set(rows.filter((r) => r.notes.some((x) => x.code === n.code)).map((r) => r.plate))];
      const page = doc.addPage([W, H]);
      pages++;
      const first = listed.get(plates[0]) ?? row;
      head(
        page,
        plates[0],
        [
          plates.length > 1 ? `Also covers ${plates.slice(1).join(", ")}` : "",
          first.type,
          first.visits,
          first.device ? `Device ${first.device}` : "",
        ]
          .filter(Boolean)
          .join(" · "),
        pages,
      );
      try {
        const a = await db.attachment.findFirst({ where: { id: n.attachmentId } });
        if (!a) throw new Error("missing");
        // Upright and as a plain JPEG whatever the stored format, so the PDF never shows a sideways scan.
        const jpg = await sharp(await readStoredFile(a.storageKey), { failOn: "error" })
          .rotate()
          .resize({ width: 1700, height: 2400, fit: "inside", withoutEnlargement: true })
          .flatten({ background: "#ffffff" })
          .jpeg({ quality: 80 })
          .toBuffer();
        const img = await doc.embedJpg(jpg);
        const box = { w: W - 2 * M, h: H - HEAD - 2 * M };
        const k = Math.min(box.w / img.width, box.h / img.height);
        const w = img.width * k;
        const h = img.height * k;
        page.drawImage(img, { x: M + (box.w - w) / 2, y: M + box.h - h, width: w, height: h });
      } catch {
        note(page, "This delivery challan could not be shown (the file is missing or is not a readable picture).");
      }
    }
  }
  if (!pages) {
    const page = doc.addPage([W, H]);
    head(page, "No delivery challans", `${qLabel(q)} · nothing attached for the vehicles listed`, 0);
  }
  return {
    name: `${qLabel(q).replace(" ", "-")}_Delivery-Challans.pdf`,
    data: await doc.save(),
    pages,
    vehicles: rows.length,
  };
}

/** Link a delivery note to one more record, or unlink it (legacy dnotes.js attach/unlink). */
export async function setLink(db: AppDb, user: CurrentUser, noteCode: string, recordCode: string, on: boolean) {
  const n = await db.deliveryNote.findFirst({ where: { code: noteCode } });
  if (!n) throw new NotFoundError("Delivery note", noteCode);
  const r = await db.serviceRecord.findFirst({ where: { code: recordCode }, select: { code: true, vid: true, plate: true } });
  if (!r) throw new NotFoundError("Record", recordCode);
  const recordCodes = on ? [...new Set([...n.recordCodes, r.code])] : n.recordCodes.filter((c) => c !== r.code);
  const vids = on && r.vid ? [...new Set([...n.vids, r.vid])] : n.vids;
  return withAuditNote(
    {
      action: on ? "Linked a delivery note" : "Unlinked a delivery note",
      label: r.plate ?? r.code,
      byName: user.fullName,
    },
    () => db.deliveryNote.update({ where: { id: n.id }, data: { recordCodes, vids } }),
  );
}

/** Store one scan (once, by content hash) and link it to a record. Returns false when the same scan was already on file. */
async function storeNote(
  user: CurrentUser,
  db: AppDb,
  file: File,
  rec: { id: string; vid?: string | null } | null,
  code: string,
) {
  const { saveFile } = await import("@/lib/ds/storage");
  const stored = await saveFile(user.client.companyId, file, { compress: true });
  await withAuditNote(
    {
      action: rec ? "Imported a delivery note" : "Imported an unmatched delivery note",
      label: file.name,
      byName: user.fullName,
    },
    async () => {
      const a = await db.attachment.create({
        data: {
          companyId: user.client.companyId,
          customerId: user.client.id,
          entityType: "DELIVERY_NOTE",
          entityId: code,
          fileName: file.name,
          storageKey: stored.key,
          thumbKey: stored.thumbKey ?? null,
          contentType: stored.contentType,
          sizeBytes: stored.size,
          kind: "PHOTO",
        },
      });
      await db.deliveryNote.create({
        data: {
          companyId: user.client.companyId,
          customerId: user.client.id,
          code,
          attachmentId: a.id,
          recordCodes: rec ? [rec.id] : [],
          vids: rec?.vid ? [rec.vid] : [],
          files: [file.name],
          byName: user.fullName,
        },
      });
    },
  );
}

const noteCode = async (file: File) => {
  const { createHash } = await import("node:crypto");
  const hash = createHash("sha256")
    .update(Buffer.from(await file.arrayBuffer()))
    .digest("hex");
  return `dn${hash.slice(0, 32)}`;
};

/**
 * Upload delivery-note scans (legacy dnotes.js:98-110 dnImport). Each file is stored once (content hash), then linked
 * to its record when the file name or folder says which (DN__<record>__…, or plate + date within 10 days). Files that
 * cannot be matched are kept unlinked, to be linked by hand.
 */
export async function uploadNotes(user: CurrentUser, files: { file: File; path: string }[]) {
  const { dnMatch, dnParse } = await import("./dnotes.rules");
  const db = dbFor(user);
  const fleet = await loadFleet(user);
  const out = { stored: 0, linked: 0, unmatched: 0, skipped: 0 };
  for (const { file, path } of files) {
    const code = await noteCode(file);
    if (await db.deliveryNote.findFirst({ where: { code }, select: { id: true } })) {
      out.skipped++;
      continue;
    }
    const p = dnParse(path || file.name);
    let rec: { id: string; vid?: string | null } | null = null;
    if (p.recId) rec = fleet.records.find((r) => r.id === p.recId) ?? null;
    else if (p.plate && fleet.vmap[p.plate])
      rec = dnMatch(
        (fleet.rByVAll[p.plate] ?? []).map((r) => ({ ...r, src: fleet.recordExtra.get(r.id)?.src ?? null })),
        p.date ?? "",
      );
    await storeNote(user, db, file, rec, code);
    out.stored++;
    if (rec) out.linked++;
    else out.unmatched++;
  }
  return out;
}

/**
 * Attach one challan to a billing-pack vehicle: the scan is stored (or, when the same picture is already on file, just
 * linked) and tied to the vehicle's record in the pack.
 */
export async function uploadChallan(user: CurrentUser, file: File, recordCode: string) {
  const db = dbFor(user);
  const rec = await db.serviceRecord.findFirst({ where: { code: recordCode }, select: { code: true, vid: true } });
  if (!rec) throw new NotFoundError("Record", recordCode);
  const code = await noteCode(file);
  if (await db.deliveryNote.findFirst({ where: { code }, select: { id: true } })) {
    await setLink(db, user, code, rec.code, true);
    return { stored: false };
  }
  await storeNote(user, db, file, { id: rec.code, vid: rec.vid }, code);
  return { stored: true };
}

/** Resolve "record id or plate (+ date)" typed by a person to a record code. */
export async function resolveRecord(user: CurrentUser, text: string, date?: string) {
  const { dnMatch } = await import("./dnotes.rules");
  const fleet = await loadFleet(user);
  const t = text.trim();
  if (fleet.records.some((r) => r.id === t)) return t;
  const vid = t.toUpperCase().replace(/[^A-Z0-9]/g, "");
  const rs = fleet.rByVAll[vid] ?? [];
  const hit = date ? dnMatch(rs, date) : rs.find((r) => r.status === "Submitted");
  if (!hit) throw new NotFoundError("Record", t);
  return hit.id;
}
