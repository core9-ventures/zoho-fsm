"use client";

import { useRef, useState, useTransition } from "react";
import { Loader2, Plus, RefreshCw, SlidersHorizontal, Upload } from "lucide-react";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  addFixedDevicesAction,
  checkFixedDevicesAction,
  importFixedDevicesAction,
  ndDeviceTaskAction,
  saveFixedRuleAction,
  takeOffFixedDeviceAction,
} from "@/modules/nd/nd.actions";

/** Any action's error as one message. */
const problem = (res: { error: string; fieldErrors?: Record<string, string[] | undefined> }) =>
  toast.error((res.fieldErrors && Object.values(res.fieldErrors).flat()[0]) || res.error);

export function CheckNow({ disabled }: { disabled: boolean }) {
  const [pending, start] = useTransition();
  const run = () =>
    start(async () => {
      const res = await checkFixedDevicesAction();
      if (!res.ok) return void problem(res);
      const d = res.data;
      if (d.running) return void toast.success(`Checking ${d.devices} devices. Refresh the page in a few minutes.`);
      toast.success(
        `Checked ${d.checked}: ${d.redo} new for redo, ${d.removal} new for removal, ${d.backOnline} back online.` +
          (d.noAnswer ? ` No answer for ${d.noAnswer}.` : ""),
      );
    });
  return (
    <Button variant="outline" size="sm" onClick={run} disabled={pending || disabled}>
      {pending ? <Loader2 className="animate-spin" /> : <RefreshCw />} Check now
    </Button>
  );
}

export function AddDevices() {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [pending, start] = useTransition();
  const file = useRef<HTMLInputElement>(null);

  const finish = (res: Awaited<ReturnType<typeof addFixedDevicesAction>>) => {
    if (!res.ok) return void problem(res);
    const { added, updated, skipped } = res.data;
    toast.success(`${added} added, ${updated} updated.` + (skipped ? ` ${skipped} could not be read.` : ""));
    setText("");
    setOpen(false);
  };
  const upload = (f: File | undefined) => {
    if (!f) return;
    const form = new FormData();
    form.set("file", f);
    start(async () => finish(await importFixedDevicesAction(form)));
    if (file.current) file.current.value = "";
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm">
          <Plus /> Add devices
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add permanent devices</DialogTitle>
          <DialogDescription>
            One per line: vehicle, device number, installation date. Only the vehicle is needed. If you have just the device number, start the
            line with a comma.
          </DialogDescription>
        </DialogHeader>
        <Label htmlFor="fixed-lines" className="sr-only">
          Vehicles and devices
        </Label>
        <Textarea
          id="fixed-lines"
          rows={7}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={"ABC-123, 10421, 2026-05-14\n, 10422"}
        />
        <div className="flex flex-wrap justify-between gap-2">
          <input ref={file} type="file" accept=".xlsx" className="hidden" onChange={(e) => upload(e.target.files?.[0])} />
          <Button variant="outline" onClick={() => file.current?.click()} disabled={pending}>
            <Upload /> Upload Excel
          </Button>
          <Button onClick={() => start(async () => finish(await addFixedDevicesAction({ text })))} disabled={pending || !text.trim()}>
            {pending && <Loader2 className="animate-spin" />} Add to list
          </Button>
        </div>
        <p className="text-muted-foreground text-xs">
          Excel needs the columns Vehicle and Device number. If the file has a &quot;Permanent? (Yes/No)&quot; column, only the rows marked Yes
          are added.
        </p>
      </DialogContent>
    </Dialog>
  );
}

type Rule = { redoDays: number; removalDays: number; installedDays: number; redoUserIds: string[]; removalUserIds: string[] };
type Person = { id: string; fullName: string; roleTitle: string | null };

export function RuleSettings({ rule, people }: { rule: Rule; people: Person[] }) {
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(rule);
  const [pending, start] = useTransition();
  const save = () =>
    start(async () => {
      const res = await saveFixedRuleAction(form);
      if (!res.ok) return void problem(res);
      toast.success("Saved. The new limits apply from the next check.");
      setOpen(false);
    });
  const team = (key: "redoUserIds" | "removalUserIds", title: string) => (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium">{title}</legend>
      <div className="max-h-40 space-y-2 overflow-y-auto rounded-md border p-2">
        {people.map((p) => (
          <Label key={p.id} className="font-normal">
            <Checkbox
              checked={form[key].includes(p.id)}
              onCheckedChange={(on) =>
                setForm((f) => ({ ...f, [key]: on === true ? [...f[key], p.id] : f[key].filter((x) => x !== p.id) }))
              }
            />
            {p.fullName}
            {p.roleTitle && <span className="text-muted-foreground text-xs">{p.roleTitle}</span>}
          </Label>
        ))}
      </div>
    </fieldset>
  );
  const days = (key: "redoDays" | "removalDays" | "installedDays", label: string) => (
    <div className="space-y-1.5">
      <Label htmlFor={key}>{label}</Label>
      <Input
        id={key}
        type="number"
        min={1}
        value={form[key] || ""}
        onChange={(e) => setForm((f) => ({ ...f, [key]: Number(e.target.value) }))}
      />
    </div>
  );
  return (
    <Dialog
      open={open}
      onOpenChange={(on) => {
        if (on) setForm(rule);
        setOpen(on);
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline" size="sm">
          <SlidersHorizontal /> Limits and teams
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90svh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Limits and teams</DialogTitle>
          <DialogDescription>When a device goes to redo or removal, and who gets the notification. The first two limits also count the days without a trip.</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-3">
          {days("redoDays", "Redo after more than (days)")}
          {days("removalDays", "Removal after more than (days)")}
          {days("installedDays", "Installed long ago: more than (days)")}
        </div>
        {team("redoUserIds", "Redo team (ND staff)")}
        {team("removalUserIds", "Removals team")}
        <p className="text-muted-foreground text-xs">If nobody is ticked, every Admin and Dispatcher is told.</p>
        <Button onClick={save} disabled={pending}>
          {pending && <Loader2 className="animate-spin" />} Save
        </Button>
      </DialogContent>
    </Dialog>
  );
}

export function TaskButtons({ id, kind, status, vehicle }: { id: string; kind: string; status: string; vehicle: string }) {
  const [pending, start] = useTransition();
  const [note, setNote] = useState("");
  const act = (action: "start" | "fixed" | "removed", done: string) =>
    start(async () => {
      const res = await ndDeviceTaskAction({ id, action, note });
      if (!res.ok) return void problem(res);
      toast.success(done);
    });
  const redo = kind === "REDO";
  return (
    <div className="flex justify-end gap-1.5">
      {status === "OPEN" && (
        <Button size="sm" variant="outline" disabled={pending} onClick={() => act("start", "Marked as started.")}>
          Start
        </Button>
      )}
      {!(redo && status === "FIXED") && (
        <AlertDialog>
          <AlertDialogTrigger asChild>
            <Button size="sm" disabled={pending}>
              {redo ? "Fixed" : "Removed"}
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{redo ? `Device on ${vehicle} fixed?` : `Device removed from ${vehicle}?`}</AlertDialogTitle>
              <AlertDialogDescription>
                {redo
                  ? "The task closes by itself when the vehicle is seen online again."
                  : "The task closes and the bot stops following this device. Its history stays."}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} placeholder="Note (optional)" aria-label="Note" />
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction
                onClick={() => (redo ? act("fixed", "Saved. Waiting to see it online.") : act("removed", "Removal closed."))}
              >
                {redo ? "Yes, fixed" : "Yes, removed"}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </div>
  );
}

export function TakeOff({ id, name }: { id: string; name: string }) {
  const [pending, start] = useTransition();
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button size="sm" variant="ghost" disabled={pending} aria-label={`Take ${name} off the list`}>
          Take off
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Take {name} off the list?</AlertDialogTitle>
          <AlertDialogDescription>The bot stops checking it and closes its open task. You can add it again later.</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            onClick={() =>
              start(async () => {
                const res = await takeOffFixedDeviceAction(id);
                if (!res.ok) return void problem(res);
                toast.success("Taken off the list.");
              })
            }
          >
            Take off
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
