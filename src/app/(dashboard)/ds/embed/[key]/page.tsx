import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { ExternalLink } from "lucide-react";
import { PageHeader } from "@/components/ds/domain/widgets";
import { Button } from "@/components/ui/button";
import { dbFor, requireUser } from "@/lib/ds/auth";
import { pageAllowed } from "@/lib/ds/permissions";
import { getLayout } from "@/modules/ds/admin";

export const metadata: Metadata = { title: "Embedded page" };

/** An embedded page from Admin › Layout (legacy embedView): another dashboard or page shown inside the portal. */
export default async function EmbedPage({ params }: { params: Promise<{ key: string }> }) {
  const { key } = await params;
  const user = await requireUser();
  const layout = await getLayout(dbFor(user));
  const e = (layout._embeds ?? []).find((x) => x.key === key);
  if (!e) notFound();
  if (!pageAllowed(user, key)) redirect("/ds/dashboard");
  const safe = /^https:\/\//i.test(e.url);
  return (
    <div className="flex h-full flex-col gap-4">
      <PageHeader
        eyebrow="Embedded page"
        title={e.name}
        actions={
          safe && (
            <Button asChild variant="outline">
              <a href={e.url} target="_blank" rel="noopener noreferrer">
                Open in a new tab <ExternalLink />
              </a>
            </Button>
          )
        }
      />
      {safe ? (
        <iframe
          src={e.url}
          title={e.name}
          className="min-h-[70vh] w-full flex-1 rounded-xl border bg-white"
          referrerPolicy="no-referrer"
          sandbox="allow-scripts allow-same-origin allow-popups allow-forms"
        />
      ) : (
        <p className="text-muted-foreground rounded-xl border p-6 text-sm">
          This page has no valid https link. Set it in Admin › Layout.
        </p>
      )}
    </div>
  );
}
