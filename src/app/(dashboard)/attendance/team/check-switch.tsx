"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Field } from "@/components/forms/field";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { setLocationCheckAction } from "@/modules/attendance/attendance.actions";

/** On again at once; off asks why and until when. */
export function CheckSwitch({ id, name, off }: { id: string; name: string; off: boolean }) {
  const router = useRouter();
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState("");
  const [until, setUntil] = useState("");
  const [errors, setErrors] = useState<Record<string, string[] | undefined>>({});
  const [busy, setBusy] = useState(false);

  const save = async (turnOff: boolean) => {
    setBusy(true);
    const res = await setLocationCheckAction({ technicianId: id, off: turnOff, until: turnOff ? until : "", reason: turnOff ? reason : "" });
    setBusy(false);
    if (!res.ok) {
      setErrors(res.fieldErrors ?? {});
      return void toast.error(res.error);
    }
    toast.success(turnOff ? `Location check is off for ${name}.` : `Location check is on for ${name}.`);
    setAsking(false);
    router.refresh();
  };

  return (
    <>
      <Switch
        checked={!off}
        disabled={busy}
        aria-label={`Location check of ${name}`}
        onCheckedChange={(on) => {
          if (on) return void save(false);
          setReason("");
          setUntil("");
          setErrors({});
          setAsking(true);
        }}
      />
      <Dialog open={asking} onOpenChange={(o) => !busy && setAsking(o)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Switch the location check off for {name}?</DialogTitle>
            <DialogDescription>They can start anywhere. Their picture and location are still saved.</DialogDescription>
          </DialogHeader>
          <Field label="Why" htmlFor="off-reason" error={errors.reason?.[0]}>
            <Input id="off-reason" maxLength={200} placeholder="e.g. Works at another site this week" value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
          <Field label="Last day (empty: until you switch it on)" htmlFor="off-until" error={errors.until?.[0]}>
            <Input id="off-until" type="date" value={until} onChange={(e) => setUntil(e.target.value)} />
          </Field>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAsking(false)} disabled={busy}>
              Cancel
            </Button>
            <Button onClick={() => save(true)} disabled={busy}>
              Switch off
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
