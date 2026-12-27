"use server";

import { cookies } from "next/headers";
import { CLIENT_COOKIE, FLEET_COOKIE, FLEET_SEP, getCurrentUser } from "@/lib/ds/auth";
import { tickOf } from "@/lib/ds/client-access";

/*
 * ds-job's modules/auth, cut down for FSM: sign-in, sign-out and passwords are FSM's (src/auth.ts, /login, /account),
 * so only the workspace pickers of the ds header are left.
 */

const cookieOpts = {
  httpOnly: true,
  sameSite: "lax" as const,
  path: "/",
  secure: process.env.NODE_ENV === "production" && !!process.env.AUTH_URL?.startsWith("https"),
};

/** Client switcher: remember the workspace (an FSM Customer id; checked against the person's clients on every request). */
export async function switchClientAction(clientId: string) {
  const user = await getCurrentUser();
  if (!user?.clients.some((c) => c.id === clientId)) return { ok: false as const };
  (await cookies()).set(CLIENT_COOKIE, clientId, cookieOpts);
  return { ok: true as const };
}

/** Fleet box: look at some fleets of the open client, or all ([]). Only fleets the person may see are accepted. */
export async function pickFleetAction(fleets: string[]) {
  const user = await getCurrentUser();
  if (!user || !Array.isArray(fleets) || fleets.some((f) => typeof f !== "string" || !user.fleetChoices.includes(f)))
    return { ok: false as const };
  const jar = await cookies();
  // Every fleet ticked is the same as none: all fleets.
  if (!fleets.length || user.fleetChoices.every((f) => fleets.includes(f))) jar.delete(FLEET_COOKIE);
  else {
    const ticks = fleets.map((f) => tickOf(user.client, user.clients, f)).join(FLEET_SEP);
    // A browser drops a cookie over 4 KB without a word.
    if (encodeURIComponent(ticks).length > 3800) return { ok: false as const, tooMany: true };
    jar.set(FLEET_COOKIE, ticks, cookieOpts);
  }
  return { ok: true as const };
}
