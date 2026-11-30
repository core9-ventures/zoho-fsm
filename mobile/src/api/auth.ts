import type { SessionUser, TokenResponse } from "@/modules/auth/auth.schema";
import { closeLocalData, openUserDb } from "../local/db";
import { syncCache } from "../local/cache";
import { ApiError, http, request, setOfflineSession } from "./http";
import { offlineLogin } from "./offlineLogin";
import { clearTokens, readTokens, saveTokens } from "./tokens";

export type { SessionUser };

const USER_KEY = "fs.user";

/** The signed-in user as last confirmed by the server, so the app can open without a signal. */
function rememberUser(user: SessionUser) {
  try {
    localStorage.setItem(USER_KEY, JSON.stringify(user));
  } catch {
    /* storage blocked: the app then needs a signal to open */
  }
}

function forgetUser() {
  try {
    localStorage.removeItem(USER_KEY);
  } catch {
    /* ignore */
  }
}

/** Technicians keep their jobs on the phone; the office screens stay online. */
const keepsDataOnPhone = (user: SessionUser) => user.role === "TECHNICIAN";

export const authApi = {
  /** Email + password → tokens are saved on the phone, the signed-in user is returned. */
  async login(email: string, password: string): Promise<SessionUser> {
    const res = await request<TokenResponse>("POST", "/auth/token", { body: { email, password }, auth: false });
    saveTokens(res);
    rememberUser(res.user);
    setOfflineSession(null);
    if (keepsDataOnPhone(res.user)) {
      await openUserDb(res.user.id);
      await offlineLogin.remember(email, password, res.user);
    }
    return res.user;
  },

  /**
   * No signal: a technician who signed in online before on this phone can open the saved jobs. The password is
   * checked against the saved hash; the server sign-in is repeated by the first call that has a signal.
   * Returns null when this phone has no offline sign-in for that email and password.
   */
  async loginOffline(email: string, password: string): Promise<SessionUser | null> {
    const user = await offlineLogin.verify(email, password);
    if (!user) return null;
    rememberUser(user);
    setOfflineSession({ email: email.trim(), password });
    await openUserDb(user.id);
    // The jobs are copied to the phone by the first sync. Without it there is nothing to work with offline.
    if (!(await syncCache.state())) {
      setOfflineSession(null);
      await closeLocalData();
      throw new ApiError(
        "No jobs are saved on this phone yet. Sign in once with a signal and wait until the top bar says Synced, then you can work offline.",
        0,
      );
    }
    return user;
  },

  hasOfflineLogin: (email: string) => offlineLogin.has(email),

  /** The signed-in user (used to restore a session when the app opens). */
  async me(opts: { quick?: boolean } = {}): Promise<SessionUser> {
    // `quick`: a technician with saved data should not wait half a minute on a weak signal to open the app.
    const user = await request<SessionUser>("GET", "/auth/me", opts.quick ? { timeoutMs: 6_000 } : {});
    rememberUser(user);
    return user;
  },

  /** The saved user, if the app cannot reach the server when it opens. */
  cachedUser(): SessionUser | null {
    try {
      const raw = localStorage.getItem(USER_KEY);
      return raw ? (JSON.parse(raw) as SessionUser) : null;
    } catch {
      return null;
    }
  },

  /** Opens the phone database of a user whose sign-in was just confirmed (technicians only). */
  async openLocalData(user: SessionUser): Promise<void> {
    if (keepsDataOnPhone(user)) await openUserDb(user.id);
  },

  /** Revokes the refresh token on the server, then forgets the tokens and the saved data on the phone. */
  async logout(): Promise<void> {
    const tokens = readTokens();
    try {
      if (tokens) await http.post("/auth/logout", { refreshToken: tokens.refreshToken });
    } catch {
      /* offline or already expired: signing out on the phone still works */
    } finally {
      clearTokens();
      forgetUser();
      setOfflineSession(null);
      // A technician's jobs and unsent changes stay on the phone (in their own database) for the next sign-in.
      // Office users have no phone data. Closing only: nothing is deleted.
      await closeLocalData();
    }
  },

  hasTokens: () => readTokens() !== null,
};
