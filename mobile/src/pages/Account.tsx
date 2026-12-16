import { Download, Loader2, RefreshCw } from "lucide-react";
import { authApi } from "../api";
import { apiBaseUrl } from "../config";
import { useAsync } from "../data/useAsync";
import { OfflineStatus } from "../components/OfflineStatus";
import { useSession } from "../session";
import { canSelfUpdate, checkForUpdate, installUpdate, useUpdate } from "../update/appUpdate";
import { APP_VERSION } from "../version";

/** Who is signed in (read from the server) and the server the app is connected to. */
export function Account() {
  const { signOut } = useSession();
  const { data: me, error, loading, reload } = useAsync(() => authApi.me());
  const update = useUpdate();

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold tracking-tight">Account</h1>

      <div className="bg-card rounded-xl border p-4">
        {loading && !me && (
          <p className="text-muted-foreground flex items-center gap-2 text-sm">
            <Loader2 className="size-4 animate-spin" /> Loading…
          </p>
        )}
        {error && (
          <div className="space-y-2">
            <p role="alert" className="text-destructive text-sm">
              {error.message}
            </p>
            <button
              type="button"
              onClick={() => void reload()}
              className="flex items-center gap-1 rounded-md border px-3 py-1.5 text-sm font-medium"
            >
              <RefreshCw className="size-4" /> Try again
            </button>
          </div>
        )}
        {me && (
          <dl className="grid grid-cols-[7rem_1fr] gap-y-2 text-sm">
            <dt className="text-muted-foreground">Name</dt>
            <dd className="font-medium">{me.fullName}</dd>
            <dt className="text-muted-foreground">Email</dt>
            <dd className="break-all">{me.email}</dd>
            <dt className="text-muted-foreground">Role</dt>
            <dd>{me.role.charAt(0) + me.role.slice(1).toLowerCase()}</dd>
            <dt className="text-muted-foreground">Company</dt>
            <dd>{me.companyName ?? "—"}</dd>
            <dt className="text-muted-foreground">Server</dt>
            <dd className="text-xs break-all">{apiBaseUrl()}</dd>
          </dl>
        )}
      </div>

      <OfflineStatus />

      {canSelfUpdate() && (
        <div className="bg-card space-y-2 rounded-xl border p-4">
          <p className="text-sm font-medium">App update</p>
          <p className="text-muted-foreground text-sm" role="status">
            {update.status === "checking" && "Checking…"}
            {update.status === "downloading" && `Downloading ${Math.round(update.progress * 100)}%`}
            {update.status === "available" && update.release && `Version ${update.release.versionName.replace(/\.0$/, "")} is available.`}
            {update.status === "uptodate" && `You have the latest version (${APP_VERSION}).`}
            {update.status === "error" && update.error}
            {update.status === "idle" && `You have version ${APP_VERSION}.`}
          </p>
          {update.release && update.release.notes && update.status !== "uptodate" && (
            <p className="text-sm">{update.release.notes}</p>
          )}
          {update.status === "available" && update.release ? (
            <button
              type="button"
              onClick={() => void installUpdate()}
              className="bg-primary text-primary-foreground flex w-full items-center justify-center gap-2 rounded-md px-4 py-2.5 text-sm font-medium"
            >
              <Download className="size-4" /> Update now
            </button>
          ) : (
            <button
              type="button"
              disabled={update.status === "checking" || update.status === "downloading"}
              onClick={() => void checkForUpdate(true)}
              className="flex w-full items-center justify-center gap-2 rounded-md border px-4 py-2.5 text-sm font-medium disabled:opacity-60"
            >
              <RefreshCw className="size-4" /> Check for updates
            </button>
          )}
        </div>
      )}

      <button
        type="button"
        onClick={() => void signOut()}
        className="w-full rounded-md border px-4 py-2.5 text-sm font-medium"
      >
        Sign out
      </button>
      <p className="text-muted-foreground text-center text-sm font-medium">FieldServe version {APP_VERSION}</p>
    </div>
  );
}
