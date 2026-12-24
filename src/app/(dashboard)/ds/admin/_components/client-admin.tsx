"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Field } from "@/components/forms/field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { createClientAction, setClientActiveAction } from "@/modules/ds/clients/clients.actions";

/** Admin › Clients (Super Admin): add a client workspace. Its data starts empty and is kept apart from the others. */
export function AddClient() {
  const router = useRouter();
  const [v, setV] = useState({ id: "", name: "", shortName: "" });
  const [errors, setErrors] = useState<Record<string, string[] | undefined>>({});
  const [pending, start] = useTransition();
  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement>) => setV({ ...v, [k]: e.target.value });
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <Field label="Client id" error={errors.id?.[0]}>
          <Input value={v.id} onChange={set("id")} placeholder="e.g. nestle" />
        </Field>
        <Field label="Name" error={errors.name?.[0]}>
          <Input value={v.name} onChange={set("name")} placeholder="e.g. Nestlé Pakistan" />
        </Field>
        <Field label="Short name (optional)" error={errors.shortName?.[0]}>
          <Input value={v.shortName} onChange={set("shortName")} />
        </Field>
      </div>
      <Button
        disabled={pending || !v.id.trim() || !v.name.trim()}
        onClick={() =>
          start(async () => {
            const res = await createClientAction(v);
            if (!res.ok) {
              setErrors(res.fieldErrors ?? {});
              toast.error(res.error);
              return;
            }
            setErrors({});
            setV({ id: "", name: "", shortName: "" });
            toast.success("Client added. Switch to it from the client menu at the top.");
            router.refresh();
          })
        }
      >
        Add client
      </Button>
    </div>
  );
}

export function ClientActive({ id, isActive, current }: { id: string; isActive: boolean; current: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  if (current) return <span className="text-muted-foreground text-xs">Open now</span>;
  return (
    <Button
      size="sm"
      variant="ghost"
      disabled={pending}
      onClick={() =>
        start(async () => {
          if (isActive && !confirm("Close this client? Nobody can open it until it is reopened; its data is kept."))
            return;
          const res = await setClientActiveAction(id, !isActive);
          if (!res.ok) toast.error(res.error);
          router.refresh();
        })
      }
    >
      {isActive ? "Close" : "Reopen"}
    </Button>
  );
}
