import { notFound } from "next/navigation";
import { ComingSoon } from "@/components/coming-soon";
import { NAV } from "@/lib/ds/nav";

/**
 * Menu destinations that later phases will build. A real page added at the same path
 * (e.g. app/(dashboard)/fleet/page.tsx) takes precedence over this catch-all.
 */
export default async function PlannedScreen({ params }: { params: Promise<{ slug: string[] }> }) {
  const { slug } = await params;
  const item = slug.length === 1 ? NAV.find((n) => n.key === slug[0]) : undefined;
  if (!item) notFound();
  return <ComingSoon title={item.label} phase={item.phase} />;
}
