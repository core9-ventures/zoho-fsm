"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Loader2, Plus } from "lucide-react";
import { toast } from "sonner";
import { Field } from "@/components/forms/field";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { removeReportEmailAction, saveReportEmailAction, sendReportToMeAction } from "@/modules/report-emails/report-emails.actions";
import { DAYS, daysLabel } from "@/modules/report-emails/report-emails.rules";

type Row = {
  id: string;
  customerId: string;
  customer: string;
  recipients: string[];
  days: number[];
  time: string;
  withFile: boolean;
  isActive: boolean;
  last: { ok: boolean; note: string; at: string } | null;
};
type Customer = { id: string; name: string };

export function EmailSchedules({ rows, customers, zone, myEmail }: { rows: Row[]; customers: Customer[]; zone: string; myEmail: string }) {
  const router = useRouter();
  const [editing, setEditing] = useState<Row | "new" | null>(null);
  const [removing, setRemoving] = useState<Row | null>(null);
  const [sending, setSending] = useState<string | null>(null);
  const [busy, start] = useTransition();

  const sendToMe = (r: Row) => {
    setSending(r.id);
    start(async () => {
      const res = await sendReportToMeAction(r.id);
      setSending(null);
      if (res.ok) toast.success(`Sent to ${res.data.to}.`);
      else toast.error(res.error, { duration: 10_000 });
    });
  };
  const remove = (r: Row) =>
    start(async () => {
      const res = await removeReportEmailAction(r.id);
      if (res.ok) toast.success("Scheduled email removed.");
      else toast.error(res.error);
      setRemoving(null);
      router.refresh();
    });

  return (
    <div className="space-y-4">
      <Button onClick={() => setEditing("new")} disabled={!customers.length}>
        <Plus /> New scheduled email
      </Button>
      {rows.length === 0 && (
        <p className="text-muted-foreground rounded-xl border border-dashed p-6 text-sm">
          {customers.length ? "No report is sent by email yet." : "There is no client with vehicles yet."}
        </p>
      )}
      <ul className="space-y-3">
        {rows.map((r) => (
          <li key={r.id} className="bg-card flex flex-wrap items-start justify-between gap-3 rounded-xl border p-4">
            <div className="min-w-0 space-y-1">
              <h2 className="font-semibold">{r.customer}: vehicle health</h2>
              <p className="text-sm">
                {r.isActive ? `${daysLabel(r.days)} at ${r.time}` : "Paused"}
                {r.withFile && <span className="text-muted-foreground"> · with the Excel list</span>}
              </p>
              <p className="text-muted-foreground text-sm break-words">To {r.recipients.join(", ")}</p>
              {r.last && (
                <p className={`text-xs ${r.last.ok ? "text-muted-foreground" : "text-destructive"}`}>
                  {r.last.ok ? r.last.note : `Not sent. ${r.last.note}`} · {r.last.at}
                </p>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" disabled={busy} title={`Sends it now to ${myEmail} only`} onClick={() => sendToMe(r)}>
                {sending === r.id && <Loader2 className="animate-spin" />} Send to me now
              </Button>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => setEditing(r)}>
                Change
              </Button>
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => setRemoving(r)}>
                Remove
              </Button>
            </div>
          </li>
        ))}
      </ul>

      {editing && <EditDialog row={editing === "new" ? null : editing} customers={customers} zone={zone} onClose={() => setEditing(null)} />}

      <AlertDialog open={!!removing} onOpenChange={(o) => !o && setRemoving(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove this scheduled email?</AlertDialogTitle>
            <AlertDialogDescription>The report of {removing?.customer} is no longer sent to these people.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction
              disabled={busy}
              onClick={(e) => {
                e.preventDefault();
                if (removing) remove(removing);
              }}
            >
              Remove
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function EditDialog({ row, customers, zone, onClose }: { row: Row | null; customers: Customer[]; zone: string; onClose: () => void }) {
  const router = useRouter();
  const [v, setV] = useState({
    customerId: row?.customerId ?? "",
    recipients: row?.recipients.join("\n") ?? "",
    days: row?.days ?? [1, 2, 3, 4, 5, 6, 7],
    time: row?.time ?? "08:00",
    withFile: row?.withFile ?? true,
    isActive: row?.isActive ?? true,
  });
  const [errors, setErrors] = useState<Record<string, string[]>>({});
  const [busy, start] = useTransition();

  const save = () =>
    start(async () => {
      setErrors({});
      const res = await saveReportEmailAction({ id: row?.id, ...v });
      if (!res.ok) {
        setErrors(res.fieldErrors ?? {});
        if (!res.fieldErrors) toast.error(res.error);
        return;
      }
      toast.success("Saved.");
      onClose();
      router.refresh();
    });

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <DialogHeader>
            <DialogTitle>{row ? "Change scheduled email" : "New scheduled email"}</DialogTitle>
            <DialogDescription>The vehicle health report of one client, sent by itself.</DialogDescription>
          </DialogHeader>
          <Field label="Client" htmlFor="customerId" error={errors.customerId?.[0]}>
            <select
              id="customerId"
              className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"
              value={v.customerId}
              onChange={(e) => setV({ ...v, customerId: e.target.value })}
            >
              <option value="">Choose a client</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Send to" htmlFor="recipients" error={errors.recipients?.[0]} hint="One email address per line. They all see who else gets it.">
            <Textarea id="recipients" rows={4} value={v.recipients} onChange={(e) => setV({ ...v, recipients: e.target.value })} />
          </Field>
          <fieldset>
            <legend className="mb-1.5 text-sm font-medium">Days</legend>
            <div className="flex flex-wrap gap-1.5">
              {DAYS.map((d, i) => {
                const on = v.days.includes(i + 1);
                return (
                  <Button
                    key={d}
                    type="button"
                    size="sm"
                    variant={on ? "default" : "outline"}
                    aria-pressed={on}
                    onClick={() => setV({ ...v, days: on ? v.days.filter((x) => x !== i + 1) : [...v.days, i + 1] })}
                  >
                    {d}
                  </Button>
                );
              })}
            </div>
            {errors.days && <p className="text-destructive mt-1 text-sm">{errors.days[0]}</p>}
          </fieldset>
          <Field label="Time" htmlFor="time" error={errors.time?.[0]} hint={`On the clock of ${zone.replace(/^.*\//, "").replace(/_/g, " ")}.`}>
            <Input id="time" type="time" className="w-36" value={v.time} onChange={(e) => setV({ ...v, time: e.target.value })} />
          </Field>
          <label className="flex items-center justify-between gap-3 text-sm">
            Attach the Excel list of all vehicles
            <Switch checked={v.withFile} onCheckedChange={(withFile) => setV({ ...v, withFile })} />
          </label>
          <label className="flex items-center justify-between gap-3 text-sm">
            Send it on these days
            <Switch checked={v.isActive} onCheckedChange={(isActive) => setV({ ...v, isActive })} />
          </label>
          <DialogFooter>
            <Button type="submit" disabled={busy}>
              {busy && <Loader2 className="animate-spin" />} Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
