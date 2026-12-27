"use client";

import { saveRecordAction, submitRecordAction } from "@/modules/ds/records/records.actions";
import type { RecordInput } from "@/modules/ds/records/records.schema";
import { createOutbox, type FileAnswer } from "./visit-outbox";
import { phoneStore, type WaitingFile, type WaitingVisit } from "./visit-store";

const UPLOAD_GIVE_UP_MS = 5 * 60_000;

async function sendFile(code: string, f: WaitingFile): Promise<FileAnswer> {
  const form = new FormData();
  form.set("file", new File([f.blob], f.name, { type: f.blob.type }));
  form.set("category", f.category);
  if (f.slot) form.set("slot", f.slot);
  if (f.gps) {
    form.set("lat", String(f.gps.lat));
    form.set("lng", String(f.gps.lng));
  }
  const res = await fetch(`/api/v1/ds/records/${encodeURIComponent(code)}/evidence`, {
    method: "POST",
    body: form,
    headers: { "x-requested-with": "portal", "idempotency-key": f.id },
    signal: AbortSignal.timeout(UPLOAD_GIVE_UP_MS),
  });
  const body = (await res.json().catch(() => null)) as { success?: boolean; message?: string } | null;
  if (res.ok && body?.success) return "sent";
  if (!body || res.status >= 500 || [401, 408, 409, 429].includes(res.status)) return "retry";
  return { refused: body.message ?? "The portal did not accept this file." };
}

/** The visits waiting on this phone (see visit-outbox). */
export const visitOutbox = createOutbox(phoneStore, {
  save: (v) => saveRecordAction(v.code, v.data!, v.begin ?? undefined, v.code ? undefined : v.visit),
  file: sendFile,
  submit: (code, v) => submitRecordAction(code, v.submit!.fix, v.submit!.at),
});

/** What was typed, kept while typing. `visit` ties the photos taken so far to it. */
export type Draft = { d: RecordInput; visit: string };
export const draftKey = (code: string | null) => `ds-visit-draft:${code ?? "new"}`;

export const drafts = {
  read(code: string | null): Draft | null {
    try {
      const raw = JSON.parse(localStorage.getItem(draftKey(code)) ?? "null") as Draft | RecordInput | null;
      if (!raw) return null;
      // Drafts of the version before kept only what was typed.
      return "d" in raw ? raw : { d: raw, visit: code ?? crypto.randomUUID() };
    } catch {
      return null;
    }
  },
  write(code: string | null, draft: Draft) {
    try {
      localStorage.setItem(draftKey(code), JSON.stringify(draft));
    } catch {
      /* storage full or blocked */
    }
  },
  clear(code: string | null) {
    try {
      localStorage.removeItem(draftKey(code));
    } catch {
      /* nothing to clear */
    }
  },
};

/** Takes a refused visit off the list to correct it, with what was typed and its photos; returns the page of its form. */
export async function reopenVisit(v: WaitingVisit) {
  if (v.data) drafts.write(v.code, { d: v.data, visit: v.visit });
  await visitOutbox.drop(v.visit);
  if (!v.code) return "/ds/records/new";
  if (v.code !== v.visit) {
    await visitOutbox.moveFiles(v.visit, v.code);
    if (drafts.read(null)?.visit === v.visit) drafts.clear(null);
  }
  return `/ds/records/${encodeURIComponent(v.code)}/edit`;
}

// A visit that reached the portal needs no draft any more, whichever page is open.
visitOutbox.onSent((visit) => {
  if (typeof localStorage !== "undefined" && drafts.read(null)?.visit === visit) drafts.clear(null);
});
