"use client";

import { Loader2, Upload } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

type Envelope = { success?: boolean; message?: string; errors?: Record<string, string[]> };

/** Uploads the APK with its version, notes and the "required" choice. */
export function PublishAppForm({ currentVersion }: { currentVersion: string | null }) {
  const router = useRouter();
  const [file, setFile] = useState<File | null>(null);
  const [versionName, setVersionName] = useState("");
  const [notes, setNotes] = useState("");
  // Required by default: phones must update before they can be used again. Untick for an optional update.
  const [required, setRequired] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function publish(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!file) return setError("Choose the APK file.");
    setBusy(true);
    const body = new FormData();
    body.set("file", file);
    body.set("versionName", versionName.trim());
    body.set("notes", notes);
    body.set("required", String(required));
    const res = await fetch("/api/v1/app/releases", { method: "POST", body }).catch(() => null);
    const json = (await res?.json().catch(() => null)) as Envelope | null;
    setBusy(false);
    if (!res) return setError("Could not reach the server. Check your connection and try again.");
    if (!res.ok || !json?.success) {
      const first = json?.errors ? Object.values(json.errors)[0]?.[0] : undefined;
      return setError(first ?? json?.message ?? "The upload failed. Please try again.");
    }
    toast.success(`Version ${versionName.trim()} published.`);
    setFile(null);
    setVersionName("");
    setNotes("");
    setRequired(true);
    router.refresh();
  }

  return (
    <Card className="py-0">
      <CardContent className="py-4">
        <form onSubmit={publish} className="space-y-3">
          <p className="font-medium">Publish a new version</p>
          <div className="space-y-1.5">
            <Label htmlFor="apk">APK file</Label>
            <Input id="apk" type="file" accept=".apk,application/vnd.android.package-archive" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="apk-version">Version</Label>
            <Input
              id="apk-version"
              value={versionName}
              onChange={(e) => setVersionName(e.target.value)}
              placeholder={currentVersion ? `Newer than ${currentVersion}, for example 1.1.0` : "For example 1.0.0"}
              inputMode="decimal"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="apk-notes">What changed (shown in the app)</Label>
            <Textarea id="apk-notes" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={1000} rows={3} />
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={required} onChange={(e) => setRequired(e.target.checked)} />
            Required: the app cannot be used until this update is installed
          </label>
          {error && (
            <p role="alert" className="text-destructive text-sm">
              {error}
            </p>
          )}
          <Button type="submit" disabled={busy}>
            {busy ? <Loader2 className="animate-spin" /> : <Upload />} Publish
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
