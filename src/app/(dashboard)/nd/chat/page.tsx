import type { Metadata } from "next";
import { NdChat } from "./nd-chat";
import { dbFor, requirePagePermission, requireRole, requireUser } from "@/lib/auth";
import { ndService } from "@/modules/nd";
import { ScreenWidgets } from "@/components/overview/screen-widgets";

export const metadata: Metadata = { title: "ND team chat" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function NdChatPage({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const user = await requireUser();
  requireRole(user, ["ADMIN", "DISPATCHER", "GATE_STAFF"]);
  requirePagePermission(user, "/nd/chat");
  const db = dbFor(user);
  const problem = await ndService.plantProblem(db, user);
  if (problem)
    return (
      <div className="mx-auto max-w-xl space-y-2">
        <h1 className="text-2xl font-semibold tracking-tight">ND team chat</h1>
        <p role="alert" className="text-muted-foreground">
          {problem}
        </p>
      </div>
    );
  const sites = await ndService.sites(db, user);
  const asked = typeof sp.site === "string" ? sp.site : "";
  const site = sites.find((s) => s.code === asked)?.code ?? sites[0]?.code ?? "";
  const [messages, counts, company] = await Promise.all([
    site ? ndService.messages(db, user, site) : Promise.resolve([]),
    ndService.recentCounts(db, user),
    db.company.findFirst({ select: { timeZone: true } }),
  ]);

  return (
    // The chat fills the whole area under the top bar, edge to edge, so more messages fit (like WhatsApp Web).
    <div className="-m-4 flex h-[calc(100%+2rem)] flex-col md:-m-6 md:h-[calc(100%+3rem)]">
      <h1 className="sr-only">ND team chat</h1>
      <ScreenWidgets line />
      <NdChat
        key={site}
        sites={sites}
        site={site}
        initial={messages}
        counts={counts}
        timeZone={company?.timeZone || "Asia/Karachi"}
        isGate={user.role === "GATE_STAFF"}
        isAdmin={user.role === "ADMIN"}
      />
    </div>
  );
}
