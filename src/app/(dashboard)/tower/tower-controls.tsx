"use client";

import { useState, useTransition, type ReactNode } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { backInUseAction, moveCaseAction, openCaseAction, reviewAlertAction, reviewCameraAction, reviewShiftAction, takeOutOfUseAction } from "@/modules/tower/tower.actions";
import { OUTCOME_LABEL, OUTCOMES } from "@/modules/tower/tower.rules";

type Result = { ok: true } | { ok: false; error: string; fieldErrors?: Record<string, string[] | undefined> };

function useRun() {
  const [pending, start] = useTransition();
  const run = (action: () => Promise<Result>, done: string, after?: () => void) =>
    start(async () => {
      const res = await action();
      if (!res.ok) return void toast.error((res.fieldErrors && Object.values(res.fieldErrors).flat()[0]) || res.error);
      toast.success(done);
      after?.();
    });
  return { pending, run };
}

function Popup({ button, title, text, children }: { button: string; title: string; text: string; children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" variant="outline">
          {button}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{text}</DialogDescription>
        </DialogHeader>
        {children(() => setOpen(false))}
      </DialogContent>
    </Dialog>
  );
}

export function ReviewButtons({ id, status }: { id: string; status: string }) {
  const { pending, run } = useRun();
  return (
    <div className="flex justify-end gap-1.5">
      {status !== "VALID" && (
        <Button
          size="sm"
          variant="outline"
          disabled={pending}
          onClick={() => run(() => reviewAlertAction({ id, status: "VALID" }), "Marked as valid.")}
        >
          Valid
        </Button>
      )}
      {status !== "FALSE" && (
        <Button
          size="sm"
          variant="ghost"
          disabled={pending}
          onClick={() => run(() => reviewAlertAction({ id, status: "FALSE" }), "Marked as a false alert.")}
        >
          False alert
        </Button>
      )}
    </div>
  );
}

/** Is the camera bot right? "Not right" takes the finding off the list until the camera changes. */
export function CameraReview({ id, review }: { id: string; review: string | null }) {
  const { pending, run } = useRun();
  return (
    <div className="flex gap-1.5">
      {review !== "RIGHT" && (
        <Button size="sm" variant="outline" disabled={pending} onClick={() => run(() => reviewCameraAction({ id, review: "RIGHT" }), "Confirmed.")}>
          Right
        </Button>
      )}
      <Button size="sm" variant="ghost" disabled={pending} onClick={() => run(() => reviewCameraAction({ id, review: "WRONG" }), "Taken off the list.")}>
        Not right
      </Button>
    </div>
  );
}

/** Did another driver take over at this stop? What a person says here stays, whatever the bot sees. */
export function ShiftReview({ id, change }: { id: string; change: string | null }) {
  const { pending, run } = useRun();
  const choice = (value: "CHANGED" | "SAME", label: string, done: string) => (
    <Button size="sm" variant={change === value ? "default" : "outline"} aria-pressed={change === value} disabled={pending} onClick={() => run(() => reviewShiftAction({ id, change: value }), done)}>
      {label}
    </Button>
  );
  return (
    <div className="flex gap-1.5">
      {choice("CHANGED", "Driver changed", "Saved: another driver.")}
      {choice("SAME", "Same driver", "Saved: same driver.")}
    </div>
  );
}

export function OutOfUse({ vehicleId, plate }: { vehicleId: string; plate: string }) {
  const { pending, run } = useRun();
  const [reason, setReason] = useState("");
  const [until, setUntil] = useState("");
  return (
    <Popup
      button="Out of use"
      title={`${plate}: out of use`}
      text="For a vehicle that is parked or in a workshop. It is not counted as offline until it is back in use."
    >
      {(close) => (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            run(() => takeOutOfUseAction({ vehicleId, reason, until }), `${plate} is out of use.`, close);
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor="out-reason">Reason</Label>
            <Input id="out-reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} placeholder="In workshop" required />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="out-until">Expected back (optional)</Label>
            <Input id="out-until" type="date" value={until} onChange={(e) => setUntil(e.target.value)} />
          </div>
          <Button type="submit" disabled={pending}>
            {pending && <Loader2 className="animate-spin" />} Save
          </Button>
        </form>
      )}
    </Popup>
  );
}

export function BackInUse({ vehicleId, plate }: { vehicleId: string; plate: string }) {
  const { pending, run } = useRun();
  return (
    <Button size="sm" variant="outline" disabled={pending} onClick={() => run(() => backInUseAction(vehicleId), `${plate} is back in use.`)}>
      Back in use
    </Button>
  );
}

export function OpenCase({ vehicleId, plate }: { vehicleId: string; plate: string }) {
  const { pending, run } = useRun();
  const [note, setNote] = useState("");
  return (
    <Popup button="Follow up" title={`Follow up ${plate}`} text="Opens a follow-up with the transporter. A vehicle has one open follow-up at a time.">
      {(close) => (
        <div className="space-y-3">
          <Label htmlFor="case-note">Note (optional)</Label>
          <Textarea id="case-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
          <Button disabled={pending} onClick={() => run(() => openCaseAction({ vehicleId, note }), "Follow-up opened.", close)}>
            {pending && <Loader2 className="animate-spin" />} Open follow-up
          </Button>
        </div>
      )}
    </Popup>
  );
}

const NEXT: Record<string, { stage: "SENT" | "REPLIED"; label: string }> = {
  OPENED: { stage: "SENT", label: "Sent to transporter" },
  SENT: { stage: "REPLIED", label: "Transporter replied" },
};

export function CaseButtons({ id, stage, plate }: { id: string; stage: string; plate: string }) {
  const { pending, run } = useRun();
  const [note, setNote] = useState("");
  const next = NEXT[stage];
  return (
    <div className="flex justify-end gap-1.5">
      {next && (
        <Button size="sm" variant="outline" disabled={pending} onClick={() => run(() => moveCaseAction({ id, stage: next.stage }), "Follow-up updated.")}>
          {next.label}
        </Button>
      )}
      <Popup button="Close" title={`Close the follow-up of ${plate}`} text="Choose how it ended.">
        {(close) => (
          <div className="space-y-3">
            <Label htmlFor="close-note">Note (optional)</Label>
            <Textarea id="close-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
            <div className="flex flex-wrap gap-2">
              {OUTCOMES.map((outcome) => (
                <Button
                  key={outcome}
                  variant="outline"
                  disabled={pending}
                  onClick={() => run(() => moveCaseAction({ id, stage: "CLOSED", outcome, note }), "Follow-up closed.", close)}
                >
                  {OUTCOME_LABEL[outcome]}
                </Button>
              ))}
            </div>
          </div>
        )}
      </Popup>
    </div>
  );
}
