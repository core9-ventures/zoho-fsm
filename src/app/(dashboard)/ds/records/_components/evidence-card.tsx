"use client";

import { CheckCircle2, Circle, FileText, Trash2, Upload } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { SlotListCard, type EvidenceApi, type OtherPhoto } from "@/components/domain/evidence-section";
import { Button } from "@/components/ui/button";
import type { WaitingFile } from "@/lib/ds/visit-store";
import { INSTALLATION_VIDEO_SECONDS } from "@/modules/installations/installations.schema";
import { categoryOfSlot, holdsMany, placeFiles, visitParts } from "@/modules/ds/records/visit-photos";
import type { MediaDto } from "@/modules/work-orders/work-orders.schema";
import type { FormEvidence } from "./record-form";

const DOCUMENTS = "Supporting Documents";
const NO_ISSUES = async () => ({ ok: false as const, error: "Issues are not part of a visit." });

/** Addresses for the files in this phone's memory, freed when they are no longer shown. */
function useLocalUrls(files: WaitingFile[]) {
  const [urls, setUrls] = useState<Record<string, string>>({});
  const made = useRef<Record<string, string>>({});
  useEffect(() => {
    const next: Record<string, string> = {};
    for (const f of files) next[f.id] = made.current[f.id] ?? URL.createObjectURL(f.blob);
    for (const [id, url] of Object.entries(made.current)) if (!next[id]) URL.revokeObjectURL(url);
    made.current = next;
    setUrls(next);
  }, [files]);
  return urls;
}

/**
 * The photos of a visit, taken as on the installation form of the technician app: one labeled box per photo, a short
 * video per part, then Other photos. They are kept on the phone first, so they work without a signal.
 */
export function EvidenceCard({
  type,
  saved,
  waiting,
  tampering,
  closed,
  onAdd,
  onRemove,
  onRemoveWaiting,
}: {
  type: string;
  saved: FormEvidence[];
  waiting: WaitingFile[];
  tampering: boolean;
  closed: boolean;
  onAdd: (file: File, category: string, slot: string | null) => Promise<boolean>;
  onRemove: (id: string) => Promise<{ ok: boolean; error?: string }>;
  onRemoveWaiting: (id: string) => Promise<void>;
}) {
  const urls = useLocalUrls(waiting);
  const picker = useRef<HTMLInputElement>(null);
  const local = new Set(waiting.map((f) => f.id));
  // A new photo waiting for its box is shown instead of the one it will replace.
  const shown = waiting.filter((f) => urls[f.id]);
  const redone = new Set(shown.flatMap((f) => (f.slot && !holdsMany(f.slot) ? [f.slot] : [])));
  const placed = [
    ...placeFiles(saved).filter((p) => !p.slot || !redone.has(p.slot)),
    ...shown.map((f) => ({ file: { id: f.id, kind: f.blob.type.split("/")[0], category: f.category, fileName: f.name, slot: f.slot }, slot: f.slot })),
  ];
  const inBoxes = placed.filter((p): p is typeof p & { slot: string } => !!p.slot);
  const boxes = inBoxes
    .filter((p) => !holdsMany(p.slot))
    .map(({ file, slot }): MediaDto => ({
      id: file.id,
      fileName: file.fileName,
      kind: file.kind === "video" ? "VIDEO" : "PHOTO",
      contentType: null,
      slot,
      createdAt: "",
      author: null,
      authorId: null,
    }));
  const others = inBoxes.filter((p) => holdsMany(p.slot)).map(({ file, slot }): OtherPhoto => ({ id: file.id, fileName: file.fileName, authorId: null, slot }));
  const documents = placed.filter((p) => !p.slot);
  const has = (category: string) => placed.some((p) => (p.slot ? categoryOfSlot(p.slot) : p.file.category) === category);
  const needed: [string, string][] = [
    ["Before", "A before photo"],
    ["After", "An after photo"],
    ["Delivery challan", "Delivery challan"],
    ...(tampering ? ([["Tampering Evidence", "A tampering photo"]] as [string, string][]) : []),
  ];

  const remove = async (id: string) => {
    if (local.has(id)) {
      await onRemoveWaiting(id);
      return { ok: true as const, data: undefined };
    }
    const r = await onRemove(id);
    return r.ok ? { ok: true as const, data: undefined } : { ok: false as const, error: r.error ?? "It could not be removed." };
  };
  const api: EvidenceApi = {
    uploadUrl: "",
    upload: async (file, { slot }) => {
      const to = slot ?? "OTHER_AFTER";
      return { ok: await onAdd(file, categoryOfSlot(to), to) };
    },
    fileUrl: (id, thumb) => urls[id] ?? (local.has(id) ? "" : `/api/v1/attachments/${id}?inline=1${thumb ? "&thumb=1" : ""}`),
    deleteFile: remove,
    setTempSensor: NO_ISSUES,
    addIssue: NO_ISSUES,
    updateIssue: NO_ISSUES,
    deleteIssue: NO_ISSUES,
    refresh: () => {},
  };

  return (
    <>
      <SlotListCard
        files={boxes}
        parts={visitParts(type, tampering)}
        video={{ label: "Device video", maxSeconds: INSTALLATION_VIDEO_SECONDS }}
        api={api}
        closed={closed}
        meId=""
        canDeleteAny={!closed}
        otherPhotos={others}
        capture
        title="Photos"
        header={
          <div className="space-y-1 text-sm">
            <p className="text-muted-foreground flex flex-wrap gap-x-4 gap-y-1">
              Needed to submit:
              {needed.map(([c, label]) => (
                <span key={c} className={`inline-flex items-center gap-1 ${has(c) ? "text-emerald-600" : "text-amber-600"}`}>
                  {has(c) ? <CheckCircle2 className="size-4" /> : <Circle className="size-4" />} {label}
                </span>
              ))}
            </p>
            {waiting.length > 0 && (
              <p className="text-amber-600">
                {waiting.length === 1 ? "1 file is" : `${waiting.length} files are`} on this phone and not sent yet.
              </p>
            )}
            {waiting
              .filter((f) => f.error)
              .map((f) => (
                <p key={f.id} className="text-destructive">
                  {f.name}: {f.error}
                </p>
              ))}
          </div>
        }
      />
      {(documents.length > 0 || !closed) && (
        <div className="bg-card space-y-2 rounded-xl border p-4">
          <div className="flex items-center gap-2">
            <h3 className="text-sm font-semibold">Documents</h3>
            {!closed && (
              <Button type="button" size="sm" variant="outline" className="ml-auto" onClick={() => picker.current?.click()}>
                <Upload /> Add a PDF or picture
              </Button>
            )}
          </div>
          {documents.map(({ file }) => (
            <div key={file.id} className="flex items-center gap-2 text-sm">
              <FileText className="text-muted-foreground size-4 shrink-0" />
              <a href={api.fileUrl!(file.id, false)} target="_blank" rel="noopener noreferrer" className="min-w-0 flex-1 truncate hover:underline">
                {file.fileName}
              </a>
              <span className="text-muted-foreground text-xs">{file.category}</span>
              {!closed && (
                <Button type="button" size="icon" variant="ghost" aria-label={`Remove ${file.fileName}`} onClick={() => void remove(file.id)}>
                  <Trash2 />
                </Button>
              )}
            </div>
          ))}
          <input
            ref={picker}
            type="file"
            multiple
            accept="image/*,application/pdf"
            className="hidden"
            onChange={async (e) => {
              const files = Array.from(e.target.files ?? []);
              e.target.value = "";
              for (const f of files) await onAdd(f, DOCUMENTS, null);
            }}
          />
        </div>
      )}
    </>
  );
}
