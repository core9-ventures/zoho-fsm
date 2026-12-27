import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
// ds-port: keep (FSM's own)
import { getCurrentUser as getFsmUser } from "@/lib/auth"; // ds-port: keep
import { homeFor as fsmHomeFor } from "@/lib/roles"; // ds-port: keep
import { currentPathname, getCurrentUser } from "@/lib/ds/auth";
import { dsMenu } from "@/lib/ds/shell";
import { APP_NAME } from "@/lib/app-name";
import { NAV } from "@/lib/ds/nav";
import { pageAllowed, pageKeyOf } from "@/lib/ds/permissions";

export const metadata: Metadata = { title: { default: "DriveSense service", template: `%s · ${APP_NAME}` } };

/**
 * The DriveSense service pages (ds-job merge) live in FSM's one frame: the (dashboard) layout draws the sidebar (with
 * the DriveSense menu group) and the top bar (client, fleets, search, Live, Ask). Here only the DriveSense access checks.
 */
export default async function DsLayout({ children }: { children: React.ReactNode }) {
  const fsm = await getFsmUser();
  if (!fsm) redirect("/api/session/end?reason=inactive");

  const user = await getCurrentUser();
  if (!user)
    return (
      <div className="flex items-start justify-center">
        <Card className="mt-10 w-full max-w-lg">
          <CardContent className="space-y-3 py-6 text-center">
            <p className="text-2xl font-semibold">No DriveSense access</p>
            <p className="text-muted-foreground text-sm">
              Your account has no DriveSense client yet. Ask a Core9 admin to tick the clients (and fleets) you work
              on.
            </p>
            <Button asChild variant="outline">
              <Link href={fsmHomeFor(fsm.role)}>Back</Link>
            </Button>
          </CardContent>
        </Card>
      </div>
    );

  // Pages the client's layout hides for everyone (Admin › Layout), plus the person's own hidden pages.
  const { hidden } = await dsMenu(user);
  const page = pageKeyOf(await currentPathname());
  if (NAV.some((n) => n.key === page) && !pageAllowed(user, page, hidden)) redirect("/ds/dashboard");

  return <>{children}</>;
}
