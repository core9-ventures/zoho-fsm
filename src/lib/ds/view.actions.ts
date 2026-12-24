"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { runAction } from "./action";
import { canSwitchView, VIEW_COOKIE, VIEWS } from "./roles";

/** The view this admin works in, Tech or Admin (a cookie for a year). Permissions stay the same in both. */
export async function setMyViewAction(view: string) {
  const r = await runAction(
    { access: (u) => canSwitchView(u.role), input: z.enum([VIEWS[0][0], VIEWS[1][0]]) },
    view,
    async ({ input }) => {
      (await cookies()).set(VIEW_COOKIE, input, {
        path: "/",
        maxAge: 365 * 24 * 3600,
        sameSite: "lax",
        httpOnly: true,
        secure: process.env.NODE_ENV === "production" && !!process.env.AUTH_URL?.startsWith("https"),
      });
      return { view: input };
    },
  );
  revalidatePath("/ds", "layout");
  return r;
}
