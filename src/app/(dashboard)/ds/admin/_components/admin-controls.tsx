"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Trash2 } from "lucide-react";
import { toast } from "sonner";
import { ReasonDialog } from "@/components/ds/domain/reason-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { removeStaffNameAction, saveStaffNameAction } from "@/modules/ds/admin/admin.actions";
import { rejectCorrectionAction } from "@/modules/ds/records/records.actions";

export function StaffNameForm() {
  const router = useRouter();
  const [raw, setRaw] = useState("");
  const [name, setName] = useState("");
  const [pending, start] = useTransition();
  return (
    <div className="flex flex-wrap items-end gap-2">
      <Input
        className="w-56"
        placeholder="As written in records"
        value={raw}
        onChange={(e) => setRaw(e.target.value)}
      />
      <Input className="w-56" placeholder="Correct name" value={name} onChange={(e) => setName(e.target.value)} />
      <Button
        disabled={pending || !raw.trim() || !name.trim()}
        onClick={() =>
          start(async () => {
            const res = await saveStaffNameAction(raw, name);
            if (!res.ok) toast.error(res.error);
            else {
              setRaw("");
              setName("");
              router.refresh();
            }
          })
        }
      >
        Save
      </Button>
    </div>
  );
}

export function RemoveStaffName({ k }: { k: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <Button
      size="icon"
      variant="ghost"
      aria-label="Remove"
      disabled={pending}
      onClick={() =>
        start(async () => {
          const res = await removeStaffNameAction(k);
          if (!res.ok) toast.error(res.error);
          router.refresh();
        })
      }
    >
      <Trash2 className="size-4" />
    </Button>
  );
}

export function RejectCorrection({ id }: { id: string }) {
  const router = useRouter();
  return (
    <ReasonDialog
      trigger={
        <Button size="sm" variant="ghost">
          Reject
        </Button>
      }
      title="Reject correction request"
      label="Why is it rejected?"
      run={(r) => rejectCorrectionAction(id, r)}
      onDone={() => router.refresh()}
    />
  );
}
