import { useEffect } from "react";
import { Download, Loader2 } from "lucide-react";
import {
  canSelfUpdate,
  checkForUpdate,
  dismissUpdate,
  installUpdate,
  isBlocked,
  useUpdate,
} from "../update/appUpdate";
import { Button, Modal } from "../ui/kit";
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

/**
 * An optional update: a popup like an app store's ("Update available", what changed, Update now / Later). "Later"
 * hides it until the app is opened again. A required update shows as a full screen instead (UpdateGate).
 */
export function UpdateBanner() {
  const u = useUpdate();
  if (!u.release || u.dismissed || isBlocked(u)) return null;
  const busy = u.status === "downloading";
  return (
    <Modal
      open
      title="Update available"
      description={`Version ${version(u.release.versionName)} of FieldServe is ready. You have version ${APP_VERSION}.`}
      onClose={() => !busy && dismissUpdate()}
      footer={
        <>
          <Button type="button" onClick={() => void installUpdate()} disabled={busy}>
            {busy ? (
              <>
                <Loader2 className="size-4 animate-spin" /> Downloading {percent(u.progress)}
              </>
            ) : (
              <>
                <Download className="size-4" /> Update now
              </>
            )}
          </Button>
          {!busy && (
            <Button type="button" variant="outline" onClick={dismissUpdate}>
              Later
            </Button>
          )}
        </>
      }
    >
      {u.release.notes && (
        <div className="text-sm">
          <p className="font-medium">What&apos;s new</p>
          <p className="text-muted-foreground whitespace-pre-line">{u.release.notes}</p>
        </div>
      )}
      {u.error && (
        <p role="alert" className="text-destructive text-sm">
          {u.error}
        </p>
      )}
      <p className="text-muted-foreground text-xs">Android asks you to tap Install after the download.</p>
    </Modal>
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
        A new version of FieldServe is available. Please update the app first, then you can use it again.
      </p>
      <p className="text-muted-foreground text-sm">
        You have version {APP_VERSION}; the new version is {version(u.release.versionName)}.
      </p>
      {u.release.notes && (
        <div className="max-w-xs text-sm">
          <p className="font-medium">What&apos;s new</p>
          <p className="text-muted-foreground whitespace-pre-line">{u.release.notes}</p>
        </div>
      )}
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
