import type { Metadata } from "next";
import { format } from "date-fns";
import { PublishAppForm } from "./mobile-app-client";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { requireRole, requireUser } from "@/lib/auth";
import { appReleasesService } from "@/modules/app-releases";

export const metadata: Metadata = { title: "Mobile app" };
export const dynamic = "force-dynamic";

const mb = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

/** Super Admin: publish the Android APK that phones update themselves from. */
export default async function MobileAppPage() {
  const user = await requireUser();
  requireRole(user, ["SUPER_ADMIN"]);
  const latest = await appReleasesService.latest();

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Mobile app</h1>
        <p className="text-muted-foreground text-sm">
          Publish a new Android version. Phones see it as &quot;Update available&quot; in the app and install it from here.
        </p>
      </div>

      <Card className="py-0">
        <CardContent className="space-y-2 py-4">
          <p className="text-muted-foreground text-xs font-medium">Current version offered to phones</p>
          {latest ? (
            <>
              <p className="text-lg font-semibold">
                {latest.versionName} {latest.required && <Badge variant="destructive">Required</Badge>}
              </p>
              <p className="text-muted-foreground text-sm">
                {mb(latest.size)} · published {format(new Date(latest.publishedAt), "dd MMM yyyy, HH:mm")} by{" "}
                {latest.publishedBy}
              </p>
              {latest.notes && <p className="text-sm">{latest.notes}</p>}
              <p className="text-muted-foreground font-mono text-xs break-all">SHA-256 {latest.sha256}</p>
            </>
          ) : (
            <p className="text-sm">No version has been published yet. Phones are told they are up to date.</p>
          )}
        </CardContent>
      </Card>

      <PublishAppForm currentVersion={latest?.versionName ?? null} />

      <Card className="py-0">
        <CardContent className="text-muted-foreground space-y-1 py-4 text-sm">
          <p className="text-foreground font-medium">Before you publish</p>
          <p>1. Raise the version in mobile/package.json, then build the APK (pnpm apk) and publish that file here.</p>
          <p>2. The version typed here must be the one built into the APK, and newer than the current one.</p>
          <p>
            3. Sign every APK with the same key. Android refuses to update an app that was signed with a different one.
          </p>
          <p>4. A required update blocks the app until the technician installs it.</p>
        </CardContent>
      </Card>
    </div>
  );
}
