import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { ClientCard } from "./client-card";
import { AddClient, ManageClients } from "./manage-clients";
import { JobRow } from "../../home/office-home";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { requireUser } from "@/lib/auth";
import { requireUser as requireDsUser } from "@/lib/ds/auth";
import { CLIENTS_PAGE } from "@/lib/ds/client-tabs";
import { clientsService } from "@/modules/ds/clients";
import { ndTabOf } from "@/lib/menu";
import { clientCards, homeOf, ndHomeOf, viewerOf, workPages, type HomeView } from "@/modules/overview";

export const metadata: Metadata = { title: "Clients" };

/** Every client this person may open, one card each and never added together. Shown when no client tab is open. */
export default async function ClientsPage({ searchParams }: { searchParams: Promise<{ add?: string }> }) {
  const user = await requireUser();
  const { shell, ds, menu, context } = await viewerOf(user);
  const nd = ndTabOf(menu, shell);
  if (!shell || !ds || shell.customer || shell.field || (ds.clients.length + (nd ? 1 : 0) < 2 && !shell.addsClients)) redirect(shell?.home ?? "/");
  const adds = shell.addsClients && shell.nav.some((n) => n.key === "admin");
  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Clients</h1>
          <p className="text-muted-foreground text-sm">Open one to work on it</p>
        </div>
        {adds && (
          <div className="flex flex-wrap gap-2">
            <Suspense>
              <Manage />
            </Suspense>
            <Button asChild variant="outline">
              <Link href={`${CLIENTS_PAGE}?add=1`}>Add a new client</Link>
            </Button>
          </div>
        )}
      </div>
      <Suspense fallback={<Waiting count={ds.clients.length} />}>
        <Cards cards={clientCards(context)} />
      </Suspense>
      {nd && (
        <Suspense fallback={<Waiting count={1} />}>
          <NdCard client={nd} i={ds.clients.length} view={ndHomeOf(menu, context)} />
        </Suspense>
      )}
      <Suspense>
        <Shared view={homeOf(menu.filter((m) => workPages(m).length > 0), context)} />
      </Suspense>
      {adds && <AddClient open={(await searchParams).add === "1"} />}
    </div>
  );
}

const GRID = "grid gap-4 sm:grid-cols-2 lg:grid-cols-3";

const Waiting = ({ count }: { count: number }) => (
  <div className={GRID}>
    {Array.from({ length: count }, (_, i) => (
      <Skeleton key={i} className="h-56 rounded-xl" />
    ))}
  </div>
);

async function Cards({ cards }: { cards: ReturnType<typeof clientCards> }) {
  const { clients, failed } = await cards;
  return (
    <>
      <div className={GRID}>
        {clients.map((c, i) => (
          <ClientCard key={c.client.id} card={c} i={i} />
        ))}
      </div>
      {failed && (
        <p role="status" className="text-muted-foreground mt-3 text-sm">
          The vehicle numbers could not be read just now. You can still open a client.
        </p>
      )}
    </>
  );
}

/** ND opens in a tab of its own, so it has a card of its own. */
async function NdCard({ client, i, view }: { client: NonNullable<ReturnType<typeof ndTabOf>>; i: number; view: Promise<HomeView> }) {
  const { jobs } = await view;
  const urgentFirst = Object.values(jobs).flat().sort((a, b) => Number(b.urgent) - Number(a.urgent));
  return (
    <div className={GRID}>
      <ClientCard card={{ client, online: null, jobs: urgentFirst.slice(0, 3) }} i={i} />
    </div>
  );
}

const Manage = async () => <ManageClients clients={await clientsService.list(await requireDsUser())} />;

async function Shared({ view }: { view: Promise<HomeView> }) {
  const { shared } = await view;
  if (!shared.length) return null;
  return (
    <section className="space-y-3">
      <h2 className="text-sm font-semibold">
        Shared by all clients <span className="text-muted-foreground ml-1 font-normal">Jobs, invoices and spare devices</span>
      </h2>
      <ul className="bg-card grid gap-x-8 rounded-xl border px-4 sm:grid-cols-2 lg:grid-cols-3">
        {shared.map((j) => (
          <JobRow key={j.href + j.action} job={j} />
        ))}
      </ul>
    </section>
  );
}
