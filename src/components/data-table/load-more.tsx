"use client";

import { Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useTransition } from "react";
import { Button } from "@/components/ui/button";

/** Loads the next rows when the end of the list comes near; the button does the same by hand. */
export function LoadMore({ href }: { href: string }) {
  const router = useRouter();
  const [loading, start] = useTransition();
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = end.current;
    if (!el || loading) return;
    const seen = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return;
        seen.disconnect();
        start(() => router.replace(href, { scroll: false }));
      },
      { root: el.closest("main"), rootMargin: "0px 0px 400px 0px" },
    );
    seen.observe(el);
    return () => seen.disconnect();
  }, [href, loading, router]);

  return (
    <div ref={end}>
      <Button
        variant="outline"
        size="sm"
        disabled={loading}
        onClick={() => start(() => router.replace(href, { scroll: false }))}
      >
        {loading && <Loader2 className="animate-spin" />} {loading ? "Loading more" : "Load more"}
      </Button>
    </div>
  );
}
