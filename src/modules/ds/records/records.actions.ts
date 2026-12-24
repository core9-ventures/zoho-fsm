"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { runAction } from "@/lib/ds/action";
import { canWriteRecords, isPortalAdmin } from "@/lib/ds/permissions";
import { loadFleet } from "@/modules/ds/fleet";
import { recordsService } from "./records.service";
import { reasonSchema, recordSchema, type RecordInput } from "./records.schema";

const done = <T>(r: T) => {
  revalidatePath("/ds", "layout");
  return r;
};

/** Save a record (new when `code` is null). Returns its code. */
export async function saveRecordAction(code: string | null, input: RecordInput) {
  return done(
    await runAction(
      { access: canWriteRecords, input: z.object({ code: z.string().nullable(), data: recordSchema }) },
      { code, data: input },
      async ({ db, user, input }) => {
        const fleet = await loadFleet(user);
        const r = await recordsService.save(db, user, fleet, input.code, input.data);
        return { code: r.code };
      },
    ),
  );
}

/** What still blocks submitting (empty = ready). */
export async function checkRecordAction(code: string) {
  return runAction({ access: canWriteRecords, input: z.string() }, code, async ({ db, user, input }) =>
    recordsService.check(db, await loadFleet(user), input),
  );
}

export async function submitRecordAction(code: string) {
  return done(
    await runAction({ access: canWriteRecords, input: z.string() }, code, async ({ db, user, input }) =>
      recordsService.submit(db, user, await loadFleet(user), input),
    ),
  );
}

/** Unlocking needs the `approve` permission (legacy forms.js:230 S.admin). */
export async function unlockRecordAction(code: string, reason: string) {
  return done(
    await runAction({ access: isPortalAdmin, input: reasonSchema }, { code, reason }, ({ db, user, input }) =>
      recordsService.unlock(db, user, input.code, input.reason),
    ),
  );
}

export async function requestCorrectionAction(code: string, reason: string) {
  return done(
    await runAction({ access: canWriteRecords, input: reasonSchema }, { code, reason }, ({ db, user, input }) =>
      recordsService.requestCorrection(db, user, input.code, input.reason),
    ),
  );
}

export async function archiveRecordAction(code: string, reason: string) {
  return done(
    await runAction({ access: isPortalAdmin, input: reasonSchema }, { code, reason }, ({ db, user, input }) =>
      recordsService.archive(db, user, input.code, input.reason),
    ),
  );
}

export async function restoreRecordAction(code: string, reason: string) {
  return done(
    await runAction({ access: isPortalAdmin, input: reasonSchema }, { code, reason }, ({ db, user, input }) =>
      recordsService.restore(db, user, input.code, input.reason),
    ),
  );
}

export async function removeEvidenceAction(code: string, attachmentId: string) {
  return done(
    await runAction(
      { access: canWriteRecords, input: z.object({ code: z.string(), id: z.string() }) },
      { code, id: attachmentId },
      ({ db, user, input }) => recordsService.removeEvidence(db, user, input.code, input.id),
    ),
  );
}

export async function rejectCorrectionAction(id: string, note: string) {
  return done(
    await runAction(
      { access: isPortalAdmin, input: z.object({ id: z.string(), note: z.string().trim().min(4).max(1000) }) },
      { id, note },
      ({ db, user, input }) => recordsService.decideCorrection(db, user, input.id, "Rejected", input.note),
    ),
  );
}
