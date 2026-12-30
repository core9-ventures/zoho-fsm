import { route } from "@/lib/api";
import { INLINE_TYPES } from "@/lib/storage";
import { NotFoundError } from "@/lib/errors";
import { DS_ONLY } from "@/lib/roles";
import { getCurrentUser as getDsUser } from "@/lib/ds/auth";
import { photoFileName } from "@/lib/ds/photo-label";
import { ATTENDANCE, attendanceService } from "@/modules/attendance";
import { assertMine } from "@/modules/field";
import { installationsService } from "@/modules/installations";
import { pictureLabel } from "@/modules/ds/records/visit-photos";
import { ndService } from "@/modules/nd";
import { PHOTO_CHANGE, photoChangesService } from "@/modules/photo-changes";
import { workOrdersService } from "@/modules/work-orders";

/** "bytes=START-END" → the slice to send, or null when it is not a usable single range. */
function parseRange(header: string | null, size: number): { start: number; end: number } | null {
  const m = /^bytes=(\d*)-(\d*)$/.exec(header ?? "");
  if (!m || (m[1] === "" && m[2] === "")) return null;
  let start: number;
  let end: number;
  if (m[1] === "") {
    // "bytes=-500": the last 500 bytes.
    start = Math.max(0, size - Number(m[2]));
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] === "" ? size - 1 : Math.min(Number(m[2]), size - 1);
  }
  return start <= end && start < size ? { start, end } : null;
}

/**
 * GET /api/v1/attachments/{id}[?inline=1] — streams the file to a signed-in user of the same company.
 * Only images, videos and PDFs are ever shown inline; everything else downloads. Byte ranges are
 * supported because Safari and iOS will not play a video without them.
 */
const ROLES = ["ADMIN", "DISPATCHER", "TECHNICIAN", "GATE_STAFF", ...DS_ONLY] as const;

export const GET = route({ roles: ROLES }, async ({ db, user, params, req }) => {
  const { meta, data, isThumb } = await workOrdersService.readAttachment(
    db,
    params.id,
    req.nextUrl.searchParams.get("thumb") === "1",
  );
  // DriveSense service roles: only files of the clients they may open (ds-job's rule).
  if (DS_ONLY.includes(user.role)) {
    const ds = await getDsUser();
    if (!ds || !meta.customerId || !ds.clients.some((c) => c.id === meta.customerId))
      throw new NotFoundError("Attachment", params.id);
  } else if (meta.entityType.startsWith("ND_")) {
    if (!(await ndService.canOpenFile(db, user, meta))) throw new NotFoundError("Attachment", params.id);
  } else if (meta.entityType === PHOTO_CHANGE) {
    if (!(await photoChangesService.canOpen(db, user, meta.id))) throw new NotFoundError("Attachment", params.id);
  } else if (meta.entityType === ATTENDANCE) {
    if (!(await attendanceService.canOpenPhoto(db, user, meta.entityId))) throw new NotFoundError("Attachment", params.id);
  } else if (user.role === "GATE_STAFF") {
    throw new NotFoundError("Attachment", params.id);
  } else if (meta.entityType === "INSTALLATION") {
    if (!(await installationsService.canOpen(db, user, meta.entityId)))
      throw new NotFoundError("Attachment", params.id);
  } else if (user.role === "TECHNICIAN") await assertMine(db, user, meta.entityId);
  // A visit's picture is saved under what it shows: plate, day, work and label.
  const visit =
    meta.entityType === "RECORD" && meta.kind === "PHOTO" && !isThumb
      ? await db.serviceRecord.findFirst({
          where: { id: meta.entityId, companyId: meta.companyId },
          select: { plate: true, type: true, date: true },
        })
      : null;
  const fileName = visit ? photoFileName(visit, pictureLabel(meta.category, meta.slot), meta.fileName) : meta.fileName;
  const type = isThumb ? "image/jpeg" : (meta.contentType ?? "application/octet-stream");
  const inline = req.nextUrl.searchParams.get("inline") === "1" && INLINE_TYPES.has(type);
  const headers: Record<string, string> = {
    "Content-Type": inline ? type : "application/octet-stream",
    "Content-Disposition": `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(fileName)}`,
    "Cache-Control": "private, max-age=300",
    "Accept-Ranges": "bytes",
    // Audio/video cannot run script, and a sandboxed document has an opaque origin that makes the
    // browser refuse its own media ('self' no longer matches), so they are served without `sandbox`.
    "Content-Security-Policy": `default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'${
      inline && /^(video|audio)\//.test(type) ? "" : "; sandbox"
    }`,
  };
  const rangeHeader = req.headers.get("range");
  const range = parseRange(rangeHeader, data.length);
  if (rangeHeader && !range) {
    return new Response(null, { status: 416, headers: { ...headers, "Content-Range": `bytes */${data.length}` } });
  }
  if (range) {
    const part = data.subarray(range.start, range.end + 1);
    return new Response(new Uint8Array(part), {
      status: 206,
      headers: {
        ...headers,
        "Content-Length": String(part.length),
        "Content-Range": `bytes ${range.start}-${range.end}/${data.length}`,
      },
    });
  }
  return new Response(new Uint8Array(data), { headers: { ...headers, "Content-Length": String(data.length) } });
});
