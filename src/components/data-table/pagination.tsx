import { LoadMore } from "./load-more";
import { MOST_ROWS } from "@/lib/pagination";

/** The end of a list: how many rows are shown, and the next ones load as you scroll down to it. */
export function Pagination({
  page,
  pageSize,
  totalCount,
  basePath,
  searchParams,
}: {
  page: number;
  pageSize: number;
  totalCount: number;
  basePath: string;
  searchParams: Record<string, string | string[] | undefined>;
}) {
  const shown = Math.min(page * pageSize, totalCount);
  const more = shown < totalCount;

  const next = () => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(searchParams)) if (typeof v === "string" && k !== "page") q.set(k, v);
    q.set("page", String(Math.max(1, Math.floor(Number(searchParams.page)) || 1) + 1));
    return `${basePath}?${q}`;
  };

  return (
    <div className="flex items-center justify-between gap-2 text-sm">
      <p className="text-muted-foreground">
        {more ? `Showing ${shown} of ${totalCount}` : `${totalCount} in total`}
        {more && shown >= MOST_ROWS && ". Search or filter to see the rest."}
      </p>
      {more && shown < MOST_ROWS && <LoadMore href={next()} />}
    </div>
  );
}
