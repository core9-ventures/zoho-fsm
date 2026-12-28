import type { Metadata } from "next";
import { Suspense } from "react";
import { OfficeHome, OfficeHomeWaiting } from "../../home/office-home";
import { requirePagePermission, requireRole, requireUser } from "@/lib/auth";
import { formatIn } from "@/lib/tz";
import { ndHomeOf, viewerOf } from "@/modules/overview";

export const metadata: Metadata = { title: "ND home" };

/** The first page of the Nestlé ND tab: how ND is doing today, and what waits. */
export default async function NdHomePage() {
  const user = await requireUser();
  requireRole(user, ["ADMIN", "DISPATCHER"]);
  requirePagePermission(user, "/nd/home");
  const { menu, context } = await viewerOf(user);
  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Nestlé ND today</h1>
        <p className="text-muted-foreground text-sm">{formatIn(new Date(), "Asia/Karachi", "EEEE, d MMMM")}</p>
      </div>
      <Suspense fallback={<OfficeHomeWaiting />}>
        <OfficeHome view={ndHomeOf(menu, context)} />
      </Suspense>
    </div>
  );
}
