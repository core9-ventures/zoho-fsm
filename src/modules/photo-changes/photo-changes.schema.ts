import { z } from "zod";
import { idParam } from "@/lib/validation";

/** The new picture is stored under this type until an admin approves it; then it moves to the record. */
export const PHOTO_CHANGE = "PHOTO_CHANGE";
export const CHANGE_STATUSES = ["PENDING", "APPROVED", "REJECTED"] as const;
export type ChangeStatus = (typeof CHANGE_STATUSES)[number];

const text = (what: string) => z.string().trim().min(3, what).max(300, "Use at most 300 characters.");
export const changeRequestSchema = z.object({ attachmentId: idParam, reason: text("Say what is wrong with the picture.") });
export const decideSchema = z
  .object({ id: idParam, approve: z.boolean(), note: z.string().trim().max(300, "Use at most 300 characters.").default("") })
  .refine((v) => v.approve || v.note.length >= 3, { path: ["note"], message: "Tell the technician why." });

/** What the technician sees on a picture: a change that waits, or the last one that was refused. */
export type ChangeState = { status: "PENDING" | "REJECTED"; note: string };
export type ChangeStates = Record<string, ChangeState>;

export type PhotoChangeRow = {
  id: string;
  status: ChangeStatus;
  reason: string;
  note: string;
  requestedBy: string;
  requestedAt: string;
  decidedBy: string;
  decidedAt: string | null;
  /** The record it is about. */
  record: { title: string; note: string; href: string } | null;
  label: string;
  oldId: string;
  newId: string;
};
