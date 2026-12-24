import type { Metadata } from "next";
import { redirect } from "next/navigation";
import type { SP } from "@/components/ds/domain/list-tools";
// ds-port: keep (FSM's own)
import { getCurrentUser as getFsmUser } from "@/lib/auth"; // ds-port: keep
import { mergedHref } from "@/lib/ds/merged-pages";
import { InstallationView } from "./_components/installation-view";

export const metadata: Metadata = { title: "Installation" };

/**
 * DriveSense-only people (Master Admin, Standard User, Viewer) open Installation here. FieldServe staff have it merged
 * into Operations › Installations (tab "DriveSense clients"), so old links take them there with the same filters.
 */
export default async function InstallationPage({ searchParams }: { searchParams: Promise<SP> }) {
  const params = await searchParams;
  const fsm = await getFsmUser();
  const merged = fsm ? mergedHref(fsm, "installation") : null;
  if (merged) {
    const qs = new URLSearchParams();
    for (const [k, val] of Object.entries(params)) {
      const one = Array.isArray(val) ? val[0] : val;
      if (one) qs.set(k, one);
    }
    redirect(qs.size ? `${merged}?${qs}` : merged);
  }
  return <InstallationView searchParams={params} path="/ds/installation" />;
}
