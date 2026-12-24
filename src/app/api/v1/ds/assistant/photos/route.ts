import { route } from "@/lib/ds/api";
import { BadRequestError } from "@/lib/ds/errors";
import { canWriteRecords } from "@/lib/ds/permissions";
import { photoTurn } from "@/modules/ds/copilot";
import { loadFleet } from "@/modules/ds/fleet";
import { evidenceCategory } from "@/modules/ds/records";

/**
 * POST /api/v1/assistant/photos (multipart: text, file × n, cat × n [Auto|Before|After|During|Supporting Documents],
 * lastDraft) — the chat with photos: reads plate / device / SIM and before/after from the photos, finds or drafts the
 * record, and attaches the files to it.
 */
export const POST = route({ access: canWriteRecords, rateLimitPerMinute: 20 }, async ({ db, user, req }) => {
  const form = await req.formData();
  const files = form.getAll("file").filter((f): f is File => f instanceof File);
  if (!files.length) throw new BadRequestError("Attach at least one file.");
  if (files.length > 20) throw new BadRequestError("Send at most 20 files at a time.");
  const cats = form.getAll("cat").map(String);
  const items = files.map((file, i) => {
    const c = cats[i] ?? "Auto";
    return { file, cat: c === "Auto" ? "Auto" : evidenceCategory.parse(c) };
  });
  const text = String(form.get("text") ?? "").slice(0, 8000);
  const lastDraft = String(form.get("lastDraft") ?? "") || undefined;
  return photoTurn(db, user, await loadFleet(user), text, items, lastDraft);
});
