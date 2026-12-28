"use client";

import { ImageUp, Loader2, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";

/** The company's logo: shown, replaced or removed at once, apart from the form's Save. */
export function CompanyLogo({ logoUrl }: { logoUrl: string | null }) {
  const router = useRouter();
  const picker = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);

  const send = async (file: File | null) => {
    setBusy(true);
    try {
      const body = new FormData();
      if (file) body.set("file", file);
      const res = await fetch("/api/v1/company/logo", file ? { method: "POST", body } : { method: "DELETE" });
      const answer = (await res.json().catch(() => null)) as { message?: string } | null;
      if (!res.ok) toast.error(answer?.message ?? "The logo could not be saved. Please try again.");
      else {
        toast.success(file ? "Logo saved." : "Logo removed.");
        router.refresh();
      }
    } catch {
      toast.error("The logo could not be saved. Check your connection.");
    } finally {
      setBusy(false);
      if (picker.current) picker.current.value = "";
    }
  };

  return (
    <div className="space-y-1.5">
      <p className="text-sm font-medium">Logo</p>
      <div className="flex flex-wrap items-center gap-3">
        {/* White behind it, as on the printed page. */}
        <div className="flex h-16 w-32 items-center justify-center rounded-md border bg-white p-2">
          {logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- served by our own signed-in address
            <img src={logoUrl} alt="Company logo" className="max-h-full max-w-full object-contain" />
          ) : (
            <span className="text-xs text-neutral-500">No logo yet</span>
          )}
        </div>
        <input
          ref={picker}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          className="sr-only"
          aria-label="Logo file"
          tabIndex={-1}
          onChange={(e) => e.target.files?.[0] && void send(e.target.files[0])}
        />
        <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => picker.current?.click()}>
          {busy ? <Loader2 className="animate-spin" /> : <ImageUp />} {logoUrl ? "Change logo" : "Upload logo"}
        </Button>
        {logoUrl && (
          <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => void send(null)}>
            <Trash2 /> Remove
          </Button>
        )}
      </div>
      <p className="text-muted-foreground text-xs">PNG, JPG or WEBP, up to 5 MB. Printed at the top of estimates and invoices.</p>
    </div>
  );
}
