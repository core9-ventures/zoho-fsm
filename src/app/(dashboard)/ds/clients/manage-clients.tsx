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
import { createClientAction, deleteClientAction, setClientActiveAction, undeleteClientAction } from "@/modules/ds/clients/clients.actions";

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

type Client = { id: string; key: string; name: string; isActive: boolean; deleted: boolean; vehicles: number; records: number };
type Ask = { what: "archive" | "delete"; client: Client };

const holds = (c: Client) =>
  [c.vehicles && `${c.vehicles.toLocaleString("en-US")} vehicles`, c.records && `${c.records.toLocaleString("en-US")} visits`].filter(Boolean).join(" and ");

/** Super Admin: every client, also the archived and deleted ones. Nothing here destroys records, so all of it can be undone. */
export function ManageClients({ clients }: { clients: Client[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [typed, setTyped] = useState("");
  const [pending, start] = useTransition();
  const run = (action: () => Promise<{ ok: true } | { ok: false; error: string }>, done: string) =>
    start(async () => {
      const res = await action();
      if (!res.ok) return void toast.error(res.error);
      toast.success(done);
      setAsk(null);
      router.refresh();
    });
  const question = (what: Ask["what"], client: Client) => {
    setTyped("");
    setAsk({ what, client });
  };
  const c = ask?.client;
  const mustType = ask?.what === "delete" && !!c && !!holds(c);
  const sure = !mustType || typed.trim().toLowerCase() === c?.name.trim().toLowerCase();
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        Manage clients
      </Button>
      <Dialog
        open={open}
        onOpenChange={(on) => {
          if (pending) return;
          setOpen(on);
          setAsk(null);
        }}
      >
        <DialogContent className="sm:max-w-xl">
          {ask && c ? (
            <form
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                if (!sure || pending) return;
                if (ask.what === "delete") run(() => deleteClientAction(c.id), `${c.name} deleted`);
                else run(() => setClientActiveAction(c.id, false), `${c.name} archived`);
              }}
            >
              <DialogHeader>
                <DialogTitle>
                  {ask.what === "delete" ? "Delete" : "Archive"} {c.name}?
                </DialogTitle>
                <DialogDescription>
                  {ask.what === "delete"
                    ? `It disappears from every screen, report and import${holds(c) ? `, with its ${holds(c)}` : ""}. You can restore it here later.`
                    : "Nobody can open it until you restore it. All its data is kept."}
                </DialogDescription>
              </DialogHeader>
              {mustType && (
                <Field label={`Type ${c.name} to delete it`}>
                  <Input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" autoFocus />
                </Field>
              )}
              <div className="flex justify-end gap-2">
                <Button type="button" variant="outline" disabled={pending} onClick={() => setAsk(null)}>
                  Cancel
                </Button>
                <Button type="submit" variant={ask.what === "delete" ? "destructive" : "default"} disabled={pending || !sure}>
                  {ask.what === "delete" ? "Delete" : "Archive"}
                </Button>
              </div>
            </form>
          ) : (
            <>
              <DialogHeader>
                <DialogTitle>Manage clients</DialogTitle>
                <DialogDescription>Archive a finished client, or delete one you do not need. Both can be restored.</DialogDescription>
              </DialogHeader>
              <ul className="-mx-1 max-h-[60vh] divide-y overflow-y-auto px-1">
                {clients.map((c) => (
                  <li key={c.id} className="flex flex-wrap items-center gap-2 py-2 text-sm">
                    <div className="min-w-0 flex-1 basis-full sm:basis-0">
                      <p className="truncate font-medium">{c.name}</p>
                      <p className="text-muted-foreground text-xs">{holds(c) || "No vehicles or visits"}</p>
                    </div>
                    <StatusBadge status={c.deleted ? "Deleted" : c.isActive ? "Active" : "Archived"} of="client" />
                    {c.isActive ? (
                      <Button size="sm" variant="outline" disabled={pending} aria-label={`Archive ${c.name}`} onClick={() => question("archive", c)}>
                        Archive
                      </Button>
                    ) : (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={pending}
                        aria-label={`Restore ${c.name}`}
                        onClick={() => run(() => (c.deleted ? undeleteClientAction(c.id) : setClientActiveAction(c.id, true)), `${c.name} restored`)}
                      >
                        Restore
                      </Button>
                    )}
                    {!c.deleted && (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="text-destructive"
                        disabled={pending}
                        aria-label={`Delete ${c.name}`}
                        onClick={() => question("delete", c)}
                      >
                        Delete
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            </>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
