"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Loader2, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";

/** "Check again" after the site fixed the problem. */
export function RetestButton({ id }: { id: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return (
    <Button
      type="button"
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        try {
          const res = await fetch(`/api/v1/nd/entries/${id}/retest`, { method: "POST" });
          const json = (await res.json().catch(() => ({}))) as { success?: boolean; message?: string };
          if (!res.ok || !json.success) toast.error(json.message ?? "Could not test again.");
          else toast.success("Tested again. The result is also in ND team chat.");
          router.refresh();
        } catch {
          toast.error("Could not reach the server.");
        } finally {
          setBusy(false);
        }
      }}
    >
      {busy ? <Loader2 className="animate-spin" /> : <RefreshCw />} Check again
    </Button>
  );
}
