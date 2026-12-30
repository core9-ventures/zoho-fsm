"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { StatusBadge } from "@/components/ds/domain/widgets";
import { Field } from "@/components/forms/field";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { CLIENTS_PAGE, OPEN_CLIENT } from "@/lib/ds/client-tabs";
import { createClientAction, setClientActiveAction } from "@/modules/ds/clients/clients.actions";

const EMPTY = { id: "", name: "", shortName: "" };

/** Super Admin: adds a client. It opens from the address (?add=1), so every "Add a new client" leads here, with no client open. */
export function AddClient({ open }: { open: boolean }) {
  const router = useRouter();
  const [v, setV] = useState(EMPTY);
  const [errors, setErrors] = useState<Record<string, string[] | undefined>>({});
  const [pending, start] = useTransition();
  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement>) => setV({ ...v, [k]: e.target.value });
  const close = () => {
    setV(EMPTY);
    setErrors({});
    router.replace(CLIENTS_PAGE);
  };
  const add = () =>
    start(async () => {
      const res = await createClientAction(v);
      if (!res.ok) {
        setErrors(res.fieldErrors ?? {});
        toast.error(res.error);
        return;
      }
      const { id } = res.data;
      toast.success(`${v.name.trim()} added`, {
        action: { label: "Open", onClick: () => window.dispatchEvent(new CustomEvent(OPEN_CLIENT, { detail: id })) },
      });
      close();
      router.refresh();
    });
  return (
    <Dialog open={open} onOpenChange={(on) => !on && !pending && close()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add a new client</DialogTitle>
          <DialogDescription>
            It starts empty, and its vehicles, records and invoices are kept apart from every other client. Give people access under Settings, Client access.
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            add();
          }}
        >
          <Field label="Name" error={errors.name?.[0]}>
            <Input value={v.name} onChange={set("name")} placeholder="e.g. Nestlé Pakistan" autoFocus />
          </Field>
          <Field label="Client id" error={errors.id?.[0]}>
            <Input value={v.id} onChange={set("id")} placeholder="e.g. nestle" />
          </Field>
          <Field label="Short name (optional)" error={errors.shortName?.[0]}>
            <Input value={v.shortName} onChange={set("shortName")} />
          </Field>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" disabled={pending} onClick={close}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending || !v.id.trim() || !v.name.trim()}>
              Add client
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Super Admin: every client, also the closed ones, to close or reopen. */
export function ClientList({ clients }: { clients: { id: string; key: string; name: string; isActive: boolean }[] }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const change = (id: string, name: string, isActive: boolean) =>
    start(async () => {
      if (isActive && !confirm(`Close ${name}? Nobody can open it until it is reopened. Its data is kept.`)) return;
      const res = await setClientActiveAction(id, !isActive);
      if (!res.ok) toast.error(res.error);
      else toast.success(`${name} ${isActive ? "closed" : "reopened"}`);
      router.refresh();
    });
  return (
    <details className="bg-card rounded-xl border">
      <summary className="focus-visible:ring-ring cursor-pointer rounded-xl px-4 py-3 text-sm font-semibold outline-none focus-visible:ring-2">
        Manage clients <span className="text-muted-foreground ml-1 font-normal">Close one that is finished, or reopen it</span>
      </summary>
      <ul className="divide-y border-t">
        {clients.map((c) => (
          <li key={c.id} className="flex items-center gap-3 px-4 py-2 text-sm">
            <span className="min-w-0 flex-1 truncate">
              {c.name} <span className="text-muted-foreground ml-1 font-mono text-xs">{c.key}</span>
            </span>
            <StatusBadge status={c.isActive ? "Active" : "Closed"} of="client" />
            <Button size="sm" variant="ghost" className="w-20" disabled={pending} onClick={() => change(c.id, c.name, c.isActive)}>
              {c.isActive ? "Close" : "Reopen"}
            </Button>
          </li>
        ))}
      </ul>
    </details>
  );
}
