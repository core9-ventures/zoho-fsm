import "server-only";
import { cookies } from "next/headers";
import { dbFor, getCurrentUser } from "./auth";
import { DEFAULT_DESIGN, DESIGN_COOKIE, isDesign, type Design } from "./design";

/** The design for this request: the person's own choice, else the client's default, else Futuristic. */
export async function currentDesign(): Promise<Design> {
  const own = (await cookies()).get(DESIGN_COOKIE)?.value;
  if (isDesign(own)) return own;
  try {
    const user = await getCurrentUser();
    if (user) {
      const row = await dbFor(user).customerSetting.findFirst({ where: { key: "design" } });
      const v = (row?.value as { default?: unknown } | null)?.default;
      if (isDesign(v)) return v;
    }
  } catch {
    /* signed out or no database: fall back */
  }
  return DEFAULT_DESIGN;
}
