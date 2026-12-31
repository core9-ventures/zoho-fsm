"use client";

import { useTransition } from "react";
import { Loader2, Pause, Play } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import type { LiveFunctionKey } from "@/lib/live-functions";
import { pauseFunctionAction } from "@/modules/connections/connections.actions";

export function FunctionButton({ id, name, paused }: { id: LiveFunctionKey; name: string; paused: boolean }) {
  const [busy, start] = useTransition();
  const press = () =>
    start(async () => {
      const res = await pauseFunctionAction({ key: id, pause: !paused });
      if (res.ok) toast.success(paused ? `${name} is on.` : `${name} is paused.`);
      else toast.error(res.error);
    });
  return (
    <Button size="sm" variant={paused ? "default" : "outline"} disabled={busy} onClick={press} aria-label={`${paused ? "Play" : "Pause"} ${name}`} className="w-24 shrink-0">
      {busy ? <Loader2 className="animate-spin" /> : paused ? <Play /> : <Pause />}
      {paused ? "Play" : "Pause"}
    </Button>
  );
}
