"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Upload } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { linkNoteAction, uploadNotesAction } from "@/modules/ds/dnotes/dnotes.actions";

/** Upload scans, or a whole folder (folder and file names give the vehicle and date). */
export function NoteUpload() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const send = (list: FileList | null) => {
    if (!list?.length) return;
    const fd = new FormData();
    for (const f of Array.from(list)) {
      fd.append("files", f);
      fd.append("paths", (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name);
    }
    start(async () => {
      const res = await uploadNotesAction(fd);
      if (!res.ok) toast.error(res.error);
      else
        toast.success(
          `${res.data.stored} stored · ${res.data.linked} linked · ${res.data.unmatched} to link by hand · ${res.data.skipped} already on file`,
        );
      router.refresh();
    });
  };
  const pick = (folder: boolean) => (
    <label className="hover:bg-accent inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-md border px-3 text-sm">
      <Upload className="size-4" /> {pending ? "Uploading…" : folder ? "Import a folder" : "Import images"}
      <input
        type="file"
        multiple
        accept="image/*"
        className="hidden"
        {...(folder ? { webkitdirectory: "", directory: "" } : {})}
        onChange={(e) => send(e.target.files)}
      />
    </label>
  );
  return (
    <div className="flex flex-wrap gap-2">
      {pick(false)}
      {pick(true)}
    </div>
  );
}

export function LinkNote({ note }: { note: string }) {
  const router = useRouter();
  const [target, setTarget] = useState("");
  const [date, setDate] = useState("");
  const [pending, start] = useTransition();
  return (
    <div className="flex flex-wrap items-center gap-1">
      <Input
        className="h-8 w-40"
        placeholder="Plate or record id"
        value={target}
        onChange={(e) => setTarget(e.target.value)}
      />
      <input
        type="date"
        className="bg-background h-8 rounded-md border px-2 text-sm"
        value={date}
        onChange={(e) => setDate(e.target.value)}
        aria-label="Visit date"
      />
      <Button
        size="sm"
        disabled={pending || !target.trim()}
        onClick={() =>
          start(async () => {
            const res = await linkNoteAction(note, target, true, date || undefined);
            if (!res.ok) toast.error(res.error);
            else toast.success("Linked");
            router.refresh();
          })
        }
      >
        Link
      </Button>
    </div>
  );
}

export function UnlinkNote({ note, record }: { note: string; record: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <button
      className="text-muted-foreground text-[10px] hover:underline"
      disabled={pending}
      onClick={() =>
        start(async () => {
          const res = await linkNoteAction(note, record, false);
          if (!res.ok) toast.error(res.error);
          router.refresh();
        })
      }
    >
      Unlink
    </button>
  );
}
