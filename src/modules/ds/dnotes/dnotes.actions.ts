"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { runAction } from "@/lib/ds/action";
import { dbFor } from "@/lib/ds/auth";
import { canSeeBilling, isPortalAdmin, type Access } from "@/lib/ds/permissions";
import { BILLING_ACTS, type BillingAct } from "./dnotes.rules";
import { resolveRecord, setBilled, setLink, uploadChallan, uploadNotes } from "./dnotes.service";

const done = <T>(r: T) => {
  revalidatePath("/ds/invoicing");
  return r;
};
const admin = (u: Access) => canSeeBilling(u) && isPortalAdmin(u);

export async function uploadNotesAction(form: FormData) {
  const files = form.getAll("files").filter((f): f is File => f instanceof File);
  const paths = form.getAll("paths").map(String);
  return done(
    await runAction({ access: admin, input: z.array(z.instanceof(File)).min(1).max(500) }, files, ({ user, input }) =>
      uploadNotes(
        user,
        input.map((file, i) => ({ file, path: paths[i] || file.name })),
      ),
    ),
  );
}

/** Link a note to a record (by record id, or plate + optional date), or unlink it. */
export async function linkNoteAction(note: string, target: string, on: boolean, date?: string) {
  return done(
    await runAction(
      {
        access: admin,
        input: z.object({
          note: z.string(),
          target: z.string().max(60),
          on: z.boolean(),
          date: z.string().max(10).optional(),
        }),
      },
      { note, target, on, date },
      async ({ user, input }) => {
        const code = input.on ? await resolveRecord(user, input.target, input.date) : input.target;
        return setLink(dbFor(user), user, input.note, code, input.on);
      },
    ),
  );
}

/** Attach a delivery challan to one vehicle of the billing pack. */
export async function uploadChallanAction(form: FormData) {
  const file = form.get("file");
  const record = String(form.get("record") ?? "");
  return done(
    await runAction(
      { access: admin, input: z.object({ file: z.instanceof(File), record: z.string().min(1).max(80) }) },
      { file, record },
      ({ user, input }) => uploadChallan(user, input.file, input.record),
    ),
  );
}

/** Mark the quarter's listed vehicles as billed today, or take that stamp off. */
export async function markBilledAction(act: BillingAct, q: string, on: boolean) {
  return done(
    await runAction(
      {
        access: admin,
        input: z.object({
          act: z.enum(Object.keys(BILLING_ACTS) as [BillingAct, ...BillingAct[]]),
          q: z.string().regex(/^\d{4}-Q[1-4]$/),
          on: z.boolean(),
        }),
      },
      { act, q, on },
      ({ user, input }) => setBilled(user, input.act, input.q, input.on),
    ),
  );
}
