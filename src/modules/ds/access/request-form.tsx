"use client";

import { useState } from "react";
import { Loader2 } from "lucide-react";
import { Field } from "@/components/forms/field";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";

export function RequestAccessForm() {
  const [v, setV] = useState({ email: "", name: "", note: "" });
  const [errors, setErrors] = useState<Record<string, string[] | undefined>>({});
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  if (done)
    return (
      <Alert>
        <AlertDescription>
          Thank you. Your request has been sent to the administrators. You will hear from them when it is approved.
        </AlertDescription>
      </Alert>
    );

  return (
    <form
      className="space-y-4"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setMsg("");
        try {
          const r = await fetch("/api/v1/ds/access-requests", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(v),
          });
          const j = await r.json().catch(() => ({}));
          if (r.ok) setDone(true);
          else {
            setErrors(j.errors ?? {});
            setMsg(j.message ?? "The request could not be sent. Try again.");
          }
        } catch {
          setMsg("The request could not be sent. Check your connection and try again.");
        } finally {
          setBusy(false);
        }
      }}
    >
      <Field label="Work email" htmlFor="email" error={errors.email?.[0]}>
        <Input
          id="email"
          type="email"
          autoComplete="email"
          required
          value={v.email}
          onChange={(e) => setV({ ...v, email: e.target.value })}
        />
      </Field>
      <Field label="Full name" htmlFor="name" error={errors.name?.[0]}>
        <Input id="name" required value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} />
      </Field>
      <Field label="What do you need it for? (optional)" htmlFor="note" error={errors.note?.[0]}>
        <Textarea
          id="note"
          rows={3}
          maxLength={500}
          value={v.note}
          onChange={(e) => setV({ ...v, note: e.target.value })}
        />
      </Field>
      {msg && <p className="text-destructive text-sm">{msg}</p>}
      <Button type="submit" className="w-full" disabled={busy}>
        {busy && <Loader2 className="animate-spin" />} Send request
      </Button>
    </form>
  );
}
