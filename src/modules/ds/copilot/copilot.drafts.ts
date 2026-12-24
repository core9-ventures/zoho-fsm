import "server-only";
import sharp from "sharp";
import { aiLimits, chat } from "@/lib/ds/ai";
import type { CurrentUser } from "@/lib/ds/auth";
import type { AppDb } from "@/lib/ds/db";
import { can, canWriteRecords } from "@/lib/ds/permissions";
import type { DerivedVehicle, Fleet } from "@/modules/ds/fleet";
import { waParse, type PasteJob } from "@/modules/ds/paste/paste";
import { recordsService } from "@/modules/ds/records";
import type { RecordInput } from "@/modules/ds/records";

/**
 * The chatbot's work side (legacy paste.js:125-230): a technician's work message becomes draft records marked
 * "to verify", and photos sent with it are read (plate, device, SIM, before/after) and attached to that draft.
 * Nothing counts until a person opens the draft, checks it, adds signatures and submits it.
 */
const ASKWORD =
  /^(what|how|when|which|who|why|show|list|give|tell|is|are|does|did|can|could|summari[sz]e|find|count)\b/i;
const WORKWORD = /install|remov|replac|redo|servic|chang|fix|done|repair|resolv|online|align|remount|sim\b/i;
const norm = (s: unknown) =>
  String(s ?? "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");

export type DraftOutcome = {
  plate: string;
  ok?: boolean;
  code?: string;
  type?: string;
  date?: string;
  device?: string;
  location?: string;
  tech?: string;
  /** Why nothing was drafted (already logged, not in the fleet…). */
  msg?: string;
  /** An existing open draft the person can still change. */
  open?: boolean;
};

const scopeVehicles = (fleet: Fleet) =>
  fleet.vehicles.filter((v) => fleet.vOk(v.id)).map((v) => ({ id: v.id, plate: v.plate, city: v.city }));

/** A work report (not a question) naming at least one vehicle → its jobs; anything else → null. */
export function workJobs(text: string, fleet: Fleet): PasteJob[] | null {
  const q = text.trim();
  if (/\?\s*$/.test(q) || ASKWORD.test(q) || !WORKWORD.test(q)) return null;
  const jobs = waParse(q, scopeVehicles(fleet), fleet.today).filter((j) => j.plate);
  return jobs.length ? jobs : null;
}

/** Records still waiting for a person to verify (legacy toVerify). */
export function toVerify(fleet: Fleet) {
  return fleet.fRecords
    .filter((r) => r.status !== "Submitted" && fleet.recordExtra.get(r.id)?.needsVerify)
    .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
}

const daysApart = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 864e5;

/** Same vehicle, same kind of work within 3 days = already logged (legacy dupOf). */
function dupOf(fleet: Fleet, v: DerivedVehicle, type: string, date: string) {
  return (fleet.rByV[v.id] ?? []).find(
    (r) =>
      !r.archived &&
      r.date &&
      daysApart(r.date, date) <= 3 &&
      (r.type === type || (r.module === "Service" && /Service/.test(type))),
  );
}

/** The record form filled from a message (legacy fillFromJob). */
function draftInput(j: PasteJob, v: DerivedVehicle, user: CurrentUser, fleet: Fleet): RecordInput {
  const type = j.type || "Service";
  const current = v.devices[0]?.serial ?? "";
  const s = j.serials.at(-1) ?? "";
  let device = "";
  let newDevice = "";
  if (type === "New Installation" || type === "Reinstallation") device = s;
  else if (type === "Device Replacement") {
    device = current;
    if (s && s !== device) newDevice = s;
  } else if (type === "Device Removal") device = current || s;
  const checks: Record<string, boolean> = {};
  if (j.replace && /Service/.test(type)) checks["Replace Device"] = true;
  if (j.sim && /sim\s*chang/i.test(j.text)) checks["Change Sim"] = true;
  const notes = [
    `From the chatbot${j.who.length ? ` (${j.who.join(", ")})` : ""}: ${j.text}`,
    j.sim ? `SIM: ${j.sim}` : "",
    j.media.length ? `Media in the post: ${j.media.join(", ")}` : "",
  ]
    .filter(Boolean)
    .join("\n")
    .slice(0, 4000);
  const now = new Intl.DateTimeFormat("en-GB", {
    timeZone: user.client.timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date());
  return {
    type,
    vid: v.id,
    date: j.date || fleet.today,
    time: j.time || now,
    status: "In progress",
    techName: j.who[0] || user.fullName,
    device,
    newDevice,
    removeTo: type === "Device Replacement" ? "Awaiting Repair" : "Removed",
    leaving: false,
    tampering: [],
    checks,
    hwCheck: {},
    notes,
    location: j.location || v.city || "",
    gps: null,
    sig: null,
  };
}

/** One draft per job in the message (legacy chatDrafts). Null when the message is not a work report. */
export async function chatDrafts(
  db: AppDb,
  user: CurrentUser,
  fleet: Fleet,
  text: string,
): Promise<DraftOutcome[] | null> {
  const jobs = workJobs(text, fleet);
  if (!jobs) return null;
  const out: DraftOutcome[] = [];
  for (const j of jobs) {
    const v = j.vid ? fleet.vmap[j.vid] : undefined;
    if (!v) {
      out.push({
        plate: j.plate,
        msg: j.other
          ? `not in the ${user.client.name} portal (the message names another client); skipped`
          : "not in the portal; add the vehicle in Fleet first, then send the message again",
      });
      continue;
    }
    const type = j.type || "Service";
    if (!v.inFleet && !/Installation/.test(type)) {
      out.push({ plate: v.plate, msg: "not in the active fleet; skipped" });
      continue;
    }
    const dup = dupOf(fleet, v, type, j.date || fleet.today);
    if (dup) {
      const open = dup.status !== "Submitted" && !dup.locked;
      out.push({
        plate: v.plate,
        msg: `already logged: ${dup.type} on ${dup.date}${dup.status !== "Submitted" ? " (draft)" : ""}`,
        code: dup.id,
        open,
      });
      continue;
    }
    if (!canWriteRecords(user)) {
      out.push({ plate: v.plate, msg: "you do not have permission to add records" });
      continue;
    }
    const input = draftInput(j, v, user, fleet);
    try {
      const r = await recordsService.save(db, user, fleet, null, input, {
        needsVerify: true,
        draftBy: "Chatbot",
        pastedFrom: "Chatbot",
        chatText: j.text.slice(0, 2000),
      });
      out.push({
        plate: v.plate,
        ok: true,
        code: r.code,
        type,
        date: input.date,
        device: input.newDevice || input.device || "",
        location: input.location || "",
        tech: input.techName || "",
      });
    } catch {
      out.push({ plate: v.plate, msg: "could not be saved; try again" });
    }
  }
  return out;
}

export function draftsReply(out: DraftOutcome[]) {
  const ok = out.filter((o) => o.ok).length;
  return ok
    ? `Drafted ${ok} record${ok > 1 ? "s" : ""} to verify. Nothing counts until you open each one, add the photos and signatures, and submit.`
    : "No draft was created.";
}

// ---------------------------------------------------------------------------------------------------------------
// Photos
// ---------------------------------------------------------------------------------------------------------------
export type PhotoIn = { file: File; cat: string };
type Vision = {
  plates?: string[];
  deviceSerials?: string[];
  sims?: string[];
  photos?: { n: number; stage?: string; shows?: string }[];
};
const CAT_OF: Record<string, string> = {
  before: "Before",
  after: "After",
  during: "During",
  document: "Supporting Documents",
};
const isImage = (f: File) => /^image\/(jpeg|png|webp)$/i.test(f.type);

/** Ask the model what the photos show (legacy chatVision). Null when no model can read images. */
async function readPhotos(text: string, images: File[], clientName: string): Promise<Vision | null> {
  if (!aiLimits().images || !images.length) return null;
  const urls: string[] = [];
  for (const f of images) {
    const small = await sharp(Buffer.from(await f.arrayBuffer()))
      .rotate()
      .resize(1280, 1280, { fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 75 })
      .toBuffer();
    urls.push(`data:image/jpeg;base64,${small.toString("base64")}`);
  }
  const prompt = `You read field photos from DriveSense dashcam installation and servicing jobs on ${clientName} trucks in Pakistan. The ${urls.length} photos are numbered 1 to ${urls.length} in the order given.
Technician's message: """${(text || "(none)").slice(0, 600)}"""
Reply with JSON only, no other text:
{"plates":[],"deviceSerials":[],"sims":[],"photos":[{"n":1,"stage":"before","shows":"few words"}]}
Rules:
- plates: vehicle registration numbers you can clearly read on a number plate or written in the photo, formatted like JW-2619, CBA-7287, AADX-264. Never guess a character.
- deviceSerials: device IDs on a device sticker, box or screen, usually 8 to 12 digits starting with 67.
- sims: SIM numbers or mobile numbers printed on a SIM card or holder.
- stage per photo: "before" (vehicle, cabin or device before work, or a fault), "after" (finished installation, neat wiring, live camera view or device online), "document" (form, receipt, signed sheet), otherwise "during".
- Leave a list empty when nothing is clearly legible.`;
  const m = await chat([
    {
      role: "user",
      content: [
        { type: "text", text: prompt },
        ...urls.map((url) => ({ type: "image_url" as const, image_url: { url } })),
      ],
    },
  ]);
  const t = String(m.content ?? "");
  const a = t.indexOf("{");
  const b = t.lastIndexOf("}");
  if (a < 0 || b < a) return null;
  try {
    return JSON.parse(t.slice(a, b + 1)) as Vision;
  } catch {
    return null;
  }
}

export type PhotoTurn = {
  reply: string;
  jobs: DraftOutcome[];
  /** The draft the files went to. */
  target?: { code: string; plate: string; type: string; files: number };
  /** Nothing was attached: the browser keeps the files so the person can say which vehicle and resend. */
  keepFiles?: boolean;
};

/** A chat turn with files (legacy chatWithPhotos). `lastDraft` is the draft this chat made most recently. */
export async function photoTurn(
  db: AppDb,
  user: CurrentUser,
  fleet: Fleet,
  text: string,
  items: PhotoIn[],
  lastDraft?: string,
): Promise<PhotoTurn> {
  const images = items.filter((x) => isImage(x.file)).slice(0, 8);
  let vis: Vision | null = null;
  try {
    vis = await readPhotos(
      text,
      images.map((x) => x.file),
      user.client.name,
    );
  } catch {
    vis = null; // reading the photos is a help, never a blocker
  }

  // What the photos say, added to the message so the parser can use it.
  const byPlate = new Map(fleet.vehicles.filter((v) => fleet.vOk(v.id)).map((v) => [norm(v.plate), v]));
  const read: string[] = [];
  let q = text;
  if (vis) {
    const plates = (vis.plates ?? []).filter((p) => byPlate.has(norm(p)));
    if (plates.length) read.push(`plate ${plates.join(", ")}`);
    if (vis.deviceSerials?.length) read.push(`device ${vis.deviceSerials.join(", ")}`);
    if (vis.sims?.length) read.push(`SIM ${vis.sims.join(", ")}`);
    if (plates.length && !waParse(q, scopeVehicles(fleet), fleet.today).some((j) => j.vid))
      q += `${q ? " " : ""}${byPlate.get(norm(plates[0]))!.plate}`;
    if (vis.deviceSerials?.length && !/(?<!\d)67\d{6,10}(?!\d)/.test(q)) q += ` device ${vis.deviceSerials[0]}`;
    if (vis.sims?.length && !/sim/i.test(q)) q += ` sim ${vis.sims[0]}`;
  }

  // Before / after per file: the model's view, else the word in the message, else During.
  const word =
    /\bbefore\b/i.test(text) && !/\bafter\b/i.test(text)
      ? "Before"
      : /\bafter\b/i.test(text) && !/\bbefore\b/i.test(text)
        ? "After"
        : "";
  for (const it of items) {
    if (it.cat !== "Auto") continue;
    const k = images.indexOf(it);
    const stage = k >= 0 ? vis?.photos?.find((p) => p.n === k + 1)?.stage : "";
    it.cat = CAT_OF[stage ?? ""] || word || "During";
  }

  // Which record: a new draft from this message, else the newest open draft for the vehicle, else the last draft.
  let target: string | undefined;
  let jobs: DraftOutcome[] = [];
  if (workJobs(q, fleet)) {
    jobs = (await chatDrafts(db, user, fleet, q)) ?? [];
    target = (jobs.find((o) => o.ok) ?? jobs.find((o) => o.code && o.open))?.code;
  }
  if (!target) {
    const vids = waParse(q, scopeVehicles(fleet), fleet.today)
      .filter((j) => j.vid)
      .map((j) => j.vid);
    const open = toVerify(fleet).filter((r) => !vids.length || vids.includes(r.vid ?? ""));
    target = vids.length ? open[0]?.id : lastDraft && open.some((r) => r.id === lastDraft) ? lastDraft : undefined;
  }
  if (!target) {
    const n = items.length;
    return {
      reply: `I couldn't tell which vehicle ${n > 1 ? `these ${n} files are` : "this file is"} for${read.length ? ` (read from the photos: ${read.join("; ")})` : ""}. Type the vehicle and what was done, e.g. "JW-2619 redo done", and send again. The photos are still attached.`,
      jobs,
      keepFiles: true,
    };
  }

  // Attach.
  const errs: string[] = [];
  const done: Record<string, number> = {};
  let n = 0;
  if (!can(user, "pics")) errs.push("your account cannot upload pictures");
  else
    for (const it of items) {
      try {
        await recordsService.addEvidence(db, user, target, it.file, it.cat);
        done[it.cat] = (done[it.cat] ?? 0) + 1;
        n++;
      } catch (err) {
        errs.push(`${it.file.name || "file"}: ${(err as Error).message || "upload failed"}`);
      }
    }
  const rec = await db.serviceRecord.findFirst({ where: { code: target }, select: { id: true, plate: true, type: true } });
  const cats = rec
    ? (
        await db.attachment.findMany({
          where: { entityType: "RECORD", entityId: rec.id },
          select: { category: true },
        })
      ).map((a) => a.category)
    : [];
  const lines = [
    n
      ? `Attached ${n} file${n > 1 ? "s" : ""} to the ${rec?.type ?? ""} draft for ${rec?.plate ?? ""}: ${Object.entries(
          done,
        )
          .map(([k, v]) => `${v} ${k.toLowerCase()}`)
          .join(", ")}.`
      : "No files were attached.",
  ];
  if (read.length) lines.push(`Read from the photos: ${read.join("; ")}.`);
  const missing = ["Before", "After"].filter((c) => !cats.includes(c));
  if (missing.length) lines.push(`Still needed before submitting: ${missing.join(" and ").toLowerCase()} photos.`);
  if (errs.length) lines.push(`Not uploaded: ${errs.join("; ")}`);
  return {
    reply: lines.join("\n"),
    jobs: jobs.filter((o) => o.code !== target),
    target: { code: target, plate: rec?.plate ?? "", type: rec?.type ?? "", files: cats.length },
  };
}
