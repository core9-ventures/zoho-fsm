import { useEffect } from "react";
import { Download, Loader2, X } from "lucide-react";
import {
  canSelfUpdate,
  checkForUpdate,
  dismissUpdate,
  installUpdate,
  isBlocked,
  useUpdate,
} from "../update/appUpdate";
import { Button } from "../ui/kit";
import { APP_VERSION } from "../version";

/** Checks for a new version when the app opens and each time it comes back to the front. Render once. */
export function useUpdateChecks() {
  useEffect(() => {
    if (!canSelfUpdate()) return;
    void checkForUpdate();
    const onVisible = () => {
      if (document.visibilityState === "visible") void checkForUpdate();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, []);
}

const percent = (p: number) => `${Math.round(p * 100)}%`;
const version = (v: string) => v.replace(/\.0$/, "");

/** "Update available" strip under the header. A required update shows as a full screen instead (UpdateGate). */
export function UpdateBanner() {
  const u = useUpdate();
  if (!u.release || u.dismissed || isBlocked(u)) return null;
  const busy = u.status === "downloading";
  return (
    <div className="bg-primary/10 flex items-center gap-3 border-b px-4 py-2 text-sm" role="status">
      <Download className="size-4 shrink-0" />
      <p className="min-w-0 flex-1">
        <span className="font-medium">Update available</span> · version {version(u.release.versionName)}
        {u.error && <span className="text-destructive block text-xs">{u.error}</span>}
      </p>
      <Button type="button" onClick={() => void installUpdate()} disabled={busy}>
        {busy ? (
          <>
            <Loader2 className="size-4 animate-spin" /> {percent(u.progress)}
          </>
        ) : (
          "Update"
        )}
      </Button>
      {!busy && (
        <button type="button" onClick={dismissUpdate} aria-label="Hide" className="p-1">
          <X className="size-4" />
        </button>
      )}
    </div>
  );
}

/** A required update: the app cannot be used until it is installed. */
export function UpdateGate() {
  const u = useUpdate();
  if (!u.release || !isBlocked(u)) return null;
  const busy = u.status === "downloading";
  return (
    <div className="bg-background fixed inset-0 z-50 flex flex-col items-center justify-center gap-4 p-6 text-center">
      <Download className="size-10" />
      <h1 className="text-xl font-semibold">Update required</h1>
      <p className="text-muted-foreground text-sm">
        You have version {APP_VERSION}. Version {version(u.release.versionName)} must be installed to keep using FieldServe.
      </p>
      {u.release.notes && <p className="max-w-xs text-sm">{u.release.notes}</p>}
      {u.error && (
        <p role="alert" className="text-destructive text-sm">
          {u.error}
        </p>
      )}
      <Button type="button" onClick={() => void installUpdate()} disabled={busy} className="w-full max-w-xs">
        {busy ? (
          <>
            <Loader2 className="size-4 animate-spin" /> Downloading {percent(u.progress)}
          </>
        ) : (
          "Update now"
        )}
      </Button>
      <p className="text-muted-foreground text-xs">
        Android asks you to tap Install. The first time it may also ask you to allow installs from FieldServe.
      </p>
    </div>
  );
}
