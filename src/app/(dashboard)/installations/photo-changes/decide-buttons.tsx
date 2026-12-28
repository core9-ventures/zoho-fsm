"use client";

import { Check, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Field } from "@/components/forms/field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { decidePhotoChangeAction } from "@/modules/photo-changes/photo-changes.actions";

/** Approve puts the new picture on the record; refusing asks for a line the technician will read. */
export function DecideButtons({ id }: { id: string }) {
  const router = useRouter();
  const [refusing, setRefusing] = useState(false);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const decide = async (approve: boolean) => {
    setBusy(true);
    const res = await decidePhotoChangeAction({ id, approve, note: approve ? "" : note });
    setBusy(false);
    if (!res.ok) {
      setError(res.fieldErrors?.note?.[0] ?? "");
      return void toast.error(res.error);
    }
    toast.success(approve ? "Approved. The new picture is on the record." : "Not approved. The technician will see why.");
    router.refresh();
  };

  if (refusing)
    return (
      <div className="flex flex-wrap items-end gap-2">
        <Field label="Why not? The technician reads this." htmlFor={`note-${id}`} error={error} className="min-w-64 flex-1">
          <Input id={`note-${id}`} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} autoFocus />
        </Field>
        <Button variant="destructive" onClick={() => decide(false)} disabled={busy}>
          Do not approve
        </Button>
        <Button variant="ghost" onClick={() => setRefusing(false)} disabled={busy}>
          Back
        </Button>
      </div>
    );
  return (
    <div className="flex gap-2">
      <Button onClick={() => decide(true)} disabled={busy}>
        <Check /> Approve
      </Button>
      <Button variant="outline" onClick={() => setRefusing(true)} disabled={busy}>
        <X /> Not approved
      </Button>
    </div>
  );
}
