"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { runAction } from "./action";
import { DESIGN_COOKIE, DESIGNS } from "./design";

/** This person's own design (a cookie for a year); "default" goes back to the client's default. */
export async function setMyDesignAction(design: string) {
  const r = await runAction({ input: z.enum(["default", ...DESIGNS.map(([k]) => k)]) }, design, async ({ input }) => {
    const jar = await cookies();
    if (input === "default") jar.delete(DESIGN_COOKIE);
    else
      jar.set(DESIGN_COOKIE, input, {
        path: "/",
        maxAge: 365 * 24 * 3600,
        sameSite: "lax",
        httpOnly: true,
        secure: process.env.NODE_ENV === "production" && !!process.env.AUTH_URL?.startsWith("https"),
      });
    return { design: input };
  });
  revalidatePath("/", "layout");
  return r;
}
