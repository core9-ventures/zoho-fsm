"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import type { ActionResult } from "@/lib/ds/action-result";

/** Ask for a reason, then run an action (old portal: reasonModal — every lock/unlock/archive has a reason). */
export function ReasonDialog({
  trigger,
  title,
  label,
  note,
  confirm = "Confirm",
  run,
  onDone,
}: {
  trigger: React.ReactNode;
  title: string;
  label: string;
  note?: string;
  confirm?: string;
  run: (reason: string) => Promise<ActionResult<unknown>>;
  onDone?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [pending, start] = useTransition();
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {note && <DialogDescription>{note}</DialogDescription>}
        </DialogHeader>
        <label className="space-y-1.5 text-sm">
          <span>{label}</span>
          <Textarea
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Required — saved in the audit trail"
            autoFocus
          />
        </label>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button
            disabled={pending || reason.trim().length < 4}
            onClick={() =>
              start(async () => {
                const res = await run(reason.trim());
                if (!res.ok) {
                  toast.error(res.error);
                  return;
                }
                toast.success("Done");
                setOpen(false);
                setReason("");
                onDone?.();
              })
            }
          >
            {confirm}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
