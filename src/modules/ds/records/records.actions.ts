"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { runAction } from "@/lib/ds/action";
import { ConflictError } from "@/lib/ds/errors";
import { idempotency } from "@/lib/ds/idempotency";
import { canWriteRecords, isPortalAdmin } from "@/lib/ds/permissions";
import { loadFleet } from "@/modules/ds/fleet";
import { recordsService } from "./records.service";
import { oldInstallationSchema, reasonSchema, recordSchema, startSchema, type OldInstallationInput, type RecordInput, type StartInput } from "./records.schema";
import { canAddOldInstallations } from "./records.track";
import type { Fix } from "@/lib/geo";

const done = <T>(r: T) => {
  revalidatePath("/ds", "layout");
  return r;
};

const saveSchema = z.object({
  code: z.string().nullable(),
  data: recordSchema,
  begin: startSchema.optional(),
  key: z.string().uuid().optional(),
});

/**
 * Save a record (new when `code` is null). Returns its code. `begin`: the technician starts work on it. `key`: made on
 * the phone for a new visit, so one whose answer was lost on the way and is sent again stays one visit.
 */
export async function saveRecordAction(code: string | null, input: RecordInput, begin?: StartInput, key?: string) {
  return done(
    await runAction({ access: canWriteRecords, input: saveSchema }, { code, data: input, begin, key }, async ({ db, user, input }) => {
      const fleet = await loadFleet(user);
      const save = async (code: string | null) => {
        const r = await recordsService.save(db, user, fleet, code, input.data, undefined, input.begin);
        return { code: r.code };
      };
      if (input.code || !input.key) return save(input.code);
      const claim = await idempotency.begin(user.id, input.key, "POST", "visit");
      if (claim.kind === "replay") return save(claim.answer.body);
      if (claim.kind !== "run") throw new ConflictError("This visit is still being saved. Try again in a moment.");
      try {
        const made = await save(null);
        await idempotency.finish(user.id, input.key, { status: 200, body: made.code });
        return made;
      } catch (e) {
        await idempotency.release(user.id, input.key).catch(() => undefined);
        throw e;
      }
    }),
  );
}

/** An installation done before this app: into the history only. */
export async function addOldInstallationAction(input: OldInstallationInput) {
  return done(
    await runAction({ access: canAddOldInstallations, input: oldInstallationSchema }, input, async ({ db, user, input }) => ({
      code: (await recordsService.addOld(db, user, await loadFleet(user), input)).code,
    })),
  );
}

/** What still blocks submitting (empty = ready). */
export async function checkRecordAction(code: string) {
  return runAction({ access: canWriteRecords, input: z.string() }, code, async ({ db, user, input }) =>
    recordsService.check(db, await loadFleet(user), input),
  );
}

/** `at`: the phone's time, for a visit submitted without a signal and sent later. */
export async function submitRecordAction(code: string, fix: Fix | null = null, at?: string) {
  return done(
    await runAction(
      { access: canWriteRecords, input: startSchema.extend({ code: z.string() }) },
      { code, fix, at },
      async ({ db, user, input }) => recordsService.submit(db, user, await loadFleet(user), input.code, input.fix, input.at),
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
