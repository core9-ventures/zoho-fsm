/**
 * Attachment kinds: FSM stores the AttachmentKind enum (PHOTO / VIDEO / DOCUMENT); ds-job's screens compare the
 * lower-case words it used ("image" / "video" / "doc"). Convert at the edges so the ported screens stay as they were.
 */
export type DsKind = "image" | "video" | "doc";
export type FsmKind = "PHOTO" | "VIDEO" | "DOCUMENT";

export const toDsKind = (k: string | null | undefined): DsKind =>
  k === "PHOTO" || k === "SIGNATURE" || k === "image" ? "image" : k === "VIDEO" || k === "video" ? "video" : "doc";

export const fsmKindOf = (contentType: string): FsmKind =>
  contentType.startsWith("video/") ? "VIDEO" : contentType.startsWith("image/") ? "PHOTO" : "DOCUMENT";
