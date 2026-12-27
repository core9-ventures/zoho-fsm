import {
  installationParts,
  installationSlotLabel,
  INSTALLATION_SLOTS,
  OTHER_AFTER_SLOT,
  OTHER_BEFORE_SLOT,
  VIDEO_BEFORE_SLOT,
  type InstallationPart,
} from "@/modules/installations/installations.schema";

/**
 * The photo boxes of a visit: the same labels as the installation form of the technician app, one photo per box. What
 * a photo proves (its category: Before, After, Delivery challan, Tampering Evidence) follows from its box, so the rules
 * for submitting, the reports and the billing pack stay as they are.
 */
const CHALLAN = "DELIVERY_CHALLAN";
/** Old visits can have several videos with no box: the new one has a box of its own, so it never replaces those. */
const VIDEO_AFTER_SLOT = "VIDEO_AFTER";
const OTHER_TAMPER_SLOT = "OTHER_TAMPERING";
const TAMPER = "Tampering Evidence";

type Part = Omit<InstallationPart, "key" | "video"> & { key: string; video: boolean };

export function visitParts(type: string, tampering: boolean): Part[] {
  const [before, after] = installationParts(type === "Device Removal" ? "REMOVAL" : "INSTALLATION");
  return [
    { ...before, title: "Before work" },
    { ...after, title: "After work", videoSlot: VIDEO_AFTER_SLOT },
    ...(tampering ? [{ key: "TAMPERING", title: "Tampering", slots: [], otherSlot: OTHER_TAMPER_SLOT, video: false, videoSlot: null }] : []),
  ];
}

const BEFORE = new Set<string>([...installationParts(null)[0].slots.map((s) => s.key), OTHER_BEFORE_SLOT, VIDEO_BEFORE_SLOT]);
const KNOWN = new Set<string>([...INSTALLATION_SLOTS.map((s) => s.key), OTHER_BEFORE_SLOT, OTHER_AFTER_SLOT, OTHER_TAMPER_SLOT, VIDEO_BEFORE_SLOT, VIDEO_AFTER_SLOT]);

export const isVisitSlot = (slot: string) => KNOWN.has(slot);
/** Other photos: many in one group. Every other box holds one file, and a new one replaces it. */
export const holdsMany = (slot: string) => slot.startsWith("OTHER_");
export const categoryOfSlot = (slot: string) =>
  slot === CHALLAN ? "Delivery challan" : slot === OTHER_TAMPER_SLOT ? TAMPER : BEFORE.has(slot) ? "Before" : "After";

/** What a picture is called for the office: "Before: Front" when it has a box, else its category. */
export function pictureLabel(category: string | null, slot: string | null | undefined): string | null {
  if (!slot || !isVisitSlot(slot) || holdsMany(slot) || slot === CHALLAN) return category;
  return slot === VIDEO_AFTER_SLOT ? "After: Video" : installationSlotLabel(slot);
}

type Filed = { kind: string; category: string | null; slot: string | null };
/**
 * The box each file is shown in; null = the list of documents. Files from before the boxes have only a category: their
 * photos show under Other photos, and a challan and a video take the empty box.
 */
export function placeFiles<T extends Filed>(files: T[]): { file: T; slot: string | null }[] {
  const taken = new Set(files.flatMap((f) => (f.slot ? [f.slot] : [])));
  const claim = (slot: string) => (taken.has(slot) ? null : (taken.add(slot), slot));
  return files.map((file) => {
    if (file.slot && isVisitSlot(file.slot)) return { file, slot: file.slot };
    const c = file.category ?? "After";
    if (file.kind === "video") return { file, slot: c === "Before" ? claim(VIDEO_BEFORE_SLOT) : c === "After" ? claim(VIDEO_AFTER_SLOT) : null };
    if (file.kind !== "image") return { file, slot: null };
    if (c === "Delivery challan") return { file, slot: claim(CHALLAN) ?? OTHER_AFTER_SLOT };
    return { file, slot: c === "Before" ? OTHER_BEFORE_SLOT : c === "After" ? OTHER_AFTER_SLOT : c === TAMPER ? OTHER_TAMPER_SLOT : null };
  });
}
