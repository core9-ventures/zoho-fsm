import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { ApiError, authApi, onSessionLost, type SessionUser } from "./api";
import { outboxStatus } from "./local/outbox";
import { forgetNdOptions } from "./pages/nd/ndShared";
import { syncStatus } from "./local/sync";

/** Which set of screens the signed-in user gets. */
export type Role = "TECHNICIAN" | "OFFICE" | "ND" | "DS";

type Session = {
  user: SessionUser | null;
  role: Role | null;
  /** True while the app checks, on opening, whether the saved sign-in is still valid. */
  restoring: boolean;
  signIn: (email: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
};

/**
 * Admin and Dispatcher use the office screens (ND and DriveSense included); gate staff only the ND screens; the
 * DriveSense service roles (Master Admin, Standard User, Viewer) only the DriveSense screens.
 */
function roleOf(user: SessionUser): Role | null {
  if (user.role === "TECHNICIAN") return "TECHNICIAN";
  if (user.role === "GATE_STAFF") return "ND";
  if (user.role === "ADMIN" || user.role === "DISPATCHER") return "OFFICE";
  if (user.role === "MASTER_ADMIN" || user.role === "STANDARD_USER" || user.role === "VIEWER") return "DS";
  return null;
}

const NOT_SUPPORTED = "This account type cannot use the mobile app yet. Please use the web portal.";

const SessionContext = createContext<Session | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [restoring, setRestoring] = useState(authApi.hasTokens());

  // Opening the app with a saved sign-in: confirm it with the server (this also refreshes an expired token).
  useEffect(() => {
    if (!authApi.hasTokens()) return;
    let cancelled = false;
    // A technician who signed in before opens the app after a few seconds even with a very weak signal.
    const saved = authApi.cachedUser();
    authApi
      .me({ quick: saved?.role === "TECHNICIAN" })
      .then(async (me) => {
        if (cancelled) return;
        if (roleOf(me)) {
          await authApi.openLocalData(me);
          if (!cancelled) setUser(me);
        } else await authApi.logout();
      })
      .catch(async (e) => {
        // No signal: a technician who signed in before keeps working from the saved data. A lost session is
        // handled by onSessionLost, and any other error leaves the sign-in screen up.
        if (!(e instanceof ApiError && e.isNetwork)) return;
        if (!saved || saved.role !== "TECHNICIAN" || !authApi.hasTokens()) return;
        await authApi.openLocalData(saved);
        if (!cancelled) setUser(saved);
      })
      .finally(() => {
        if (!cancelled) setRestoring(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // The refresh token stopped working: back to the sign-in screen.
  useEffect(() => onSessionLost(() => setUser(null)), []);

  const signIn = useCallback(async (email: string, password: string) => {
    // The ND plant list belongs to the previous user.
    forgetNdOptions();
    let me: SessionUser;
    try {
      me = await authApi.login(email.trim(), password);
    } catch (e) {
      // No signal: a technician who signed in online before on this phone can still open the saved jobs.
      if (!(e instanceof ApiError && e.isNetwork)) throw e;
      const offline = await authApi.loginOffline(email, password);
      if (offline) {
        setUser(offline);
        return;
      }
      throw authApi.hasOfflineLogin(email)
        ? new ApiError("Email or password is wrong.", 401)
        : new ApiError(
            "No signal. Offline sign-in works only for a technician who has already signed in on this phone with a signal.",
            0,
          );
    }
    if (!roleOf(me)) {
      await authApi.logout();
      throw new ApiError(NOT_SUPPORTED, 403);
    }
    setUser(me);
  }, []);

  const signOut = useCallback(async () => {
    // Changes that were never sent are kept on the phone for the next sign-in: say so before leaving.
    const waiting = outboxStatus.get().pending + outboxStatus.get().failed;
    if (
      user?.role === "TECHNICIAN" &&
      syncStatus.get().available &&
      syncStatus.get().lastSyncedAt === null &&
      !window.confirm(
        "Your jobs are not saved on this phone yet (the top bar does not say Synced). If you sign out now you cannot work offline until you sign in again with a signal. Sign out anyway?",
      )
    )
      return;
    if (
      waiting > 0 &&
      !window.confirm(
        `${waiting} change${waiting === 1 ? " has" : "s have"} not reached the server yet. They stay on this phone and are sent when you sign in again with a signal. Sign out anyway?`,
      )
    )
      return;
    await authApi.logout();
    setUser(null);
  }, [user]);

  const value = useMemo<Session>(
    () => ({ user, role: user ? roleOf(user) : null, restoring, signIn, signOut }),
    [user, restoring, signIn, signOut],
  );
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

/** May the signed-in user do this (e.g. "installations:edit")? Built-in roles may; a custom role needs the right. */
// eslint-disable-next-line react-refresh/only-export-components
export function useMay(permission: string): boolean {
  const { user } = useSession();
  return !user?.rights || user.rights.includes(permission);
}

// eslint-disable-next-line react-refresh/only-export-components
export function useSession() {
  const s = useContext(SessionContext);
  if (!s) throw new Error("useSession must be used inside SessionProvider");
  return s;
}
