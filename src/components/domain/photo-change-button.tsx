"use client";

import { Camera, Clock, Images, Loader2, Pencil, RotateCw } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { CameraCapture, canOpenCamera } from "@/components/domain/camera-capture";
import { Field } from "@/components/forms/field";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import type { ChangeState } from "@/modules/photo-changes/photo-changes.schema";

/** The picture turned a quarter to the right, as a new file. */
async function turned(source: Blob): Promise<File> {
  const img = await createImageBitmap(source);
  const canvas = document.createElement("canvas");
  canvas.width = img.height;
  canvas.height = img.width;
  const g = canvas.getContext("2d")!;
  g.translate(canvas.width, 0);
  g.rotate(Math.PI / 2);
  g.drawImage(img, 0, 0);
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", 0.92));
  if (!blob) throw new Error("no picture");
  return new File([blob], "turned.jpg", { type: "image/jpeg" });
}

/**
 * Edit on a picture of a finished record: take it again, choose another one or turn it, say why, and send it. The
 * picture on the record stays until an admin approves the new one. Sits on top of the picture.
 */
export function PhotoChangeButton({ id, label, state }: { id: string; label: string; state?: ChangeState }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [cam, setCam] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [url, setUrl] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const camera = useRef<HTMLInputElement>(null);
  const gallery = useRef<HTMLInputElement>(null);
  const current = `/api/v1/attachments/${id}?inline=1`;

  useEffect(() => {
    if (!file) return setUrl("");
    const next = URL.createObjectURL(file);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [file]);

  if (state?.status === "PENDING")
    return (
      <span className="absolute right-1 bottom-1 flex items-center gap-1 rounded bg-blue-600 px-1.5 py-0.5 text-[11px] font-medium text-white">
        <Clock className="size-3" /> Waiting
      </span>
    );

  const close = () => {
    setOpen(false);
    setFile(null);
    setReason("");
    setError("");
  };
  const turn = async () => {
    setBusy(true);
    try {
      setFile(await turned(file ?? (await (await fetch(current)).blob())));
    } catch {
      toast.error("This picture could not be turned. Take it again instead.");
    }
    setBusy(false);
  };
  const send = async () => {
    if (!file) return setError("Take the picture again, choose another one or turn it first.");
    if (reason.trim().length < 3) return setError("Say what is wrong with the picture.");
    setBusy(true);
    const body = new FormData();
    body.append("attachmentId", id);
    body.append("reason", reason);
    body.append("file", file);
    const res = await fetch("/api/v1/field/photo-changes", { method: "POST", body }).catch(() => null);
    const json = (await res?.json().catch(() => null)) as { message?: string } | null;
    setBusy(false);
    if (!res?.ok) return setError(json?.message ?? "It could not be sent. Check your connection and try again.");
    toast.success("Sent. An admin will approve it.");
    close();
    router.refresh();
  };
  const pick = (f?: File) => {
    if (f) {
      setFile(f);
      setError("");
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={`Edit ${label}`}
        className="absolute right-1 bottom-1 flex items-center gap-1 rounded bg-black/65 px-1.5 py-1 text-[11px] font-medium text-white hover:bg-black/85"
      >
        <Pencil className="size-3" /> Edit
      </button>
      {/* Away while the camera is open: a dialog blocks every press outside itself. */}
      <Dialog open={open && !cam} onOpenChange={(o) => (o ? setOpen(true) : !busy && close())}>
        <DialogContent className="max-h-[92svh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Edit picture: {label}</DialogTitle>
            <DialogDescription>The record keeps the old picture until an admin approves the new one.</DialogDescription>
          </DialogHeader>
          {state?.status === "REJECTED" && (
            <p className="rounded-md border border-amber-500/60 px-3 py-2 text-sm text-amber-700 dark:text-amber-400">
              Your last change was not approved{state.note ? `: ${state.note}` : "."}
            </p>
          )}
          <figure className="bg-muted overflow-hidden rounded-md border">
            {/* eslint-disable-next-line @next/next/no-img-element -- authenticated API URL or a local preview */}
            <img src={url || current} alt={label} className="max-h-[38svh] w-full object-contain" />
            <figcaption className="text-muted-foreground border-t px-3 py-1.5 text-xs">{file ? "New picture" : "Picture on the record now"}</figcaption>
          </figure>
          <div className="grid grid-cols-3 gap-2">
            <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => (canOpenCamera() ? setCam(true) : camera.current?.click())}>
              <Camera /> Retake
            </Button>
            <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => gallery.current?.click()}>
              <Images /> Gallery
            </Button>
            <Button type="button" variant="outline" size="sm" disabled={busy} onClick={turn}>
              <RotateCw /> Turn
            </Button>
          </div>
          <input ref={camera} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => pick(e.target.files?.[0])} />
          <input ref={gallery} type="file" accept="image/*" className="hidden" onChange={(e) => pick(e.target.files?.[0])} />
          <Field label="What is wrong with the old picture?" htmlFor="change-reason" error={error}>
            <Textarea id="change-reason" rows={2} maxLength={300} placeholder="e.g. Blurry, the meter cannot be read" value={reason} onChange={(e) => {
                setReason(e.target.value);
                setError("");
              }} />
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={close} disabled={busy}>
              Cancel
            </Button>
            <Button type="button" onClick={send} disabled={busy}>
              {busy && <Loader2 className="animate-spin" />} Send for approval
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {cam && (
        <CameraCapture
          open
          mode="single"
          title={label}
          onClose={() => setCam(false)}
          onShot={async (f) => {
            pick(f);
            return true;
          }}
        />
      )}
    </>
  );
}
