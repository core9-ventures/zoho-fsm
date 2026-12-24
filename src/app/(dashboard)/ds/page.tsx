import { redirect } from "next/navigation";
import { cookies, headers } from "next/headers";
import { getCurrentUser } from "@/lib/ds/auth";
import { homeFor, VIEW_COOKIE } from "@/lib/ds/roles";

/** "/ds" (the FSM menu link) forwards to the person's ds home; without ds access the layout explains why. */
export default async function DsHome() {
  const user = await getCurrentUser();
  if (!user) return null;
  const phone = /Mobi|Android|iPhone|iPod/i.test((await headers()).get("user-agent") ?? "");
  redirect(homeFor(user.role, phone, (await cookies()).get(VIEW_COOKIE)?.value));
}
