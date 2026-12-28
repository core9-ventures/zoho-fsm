"use client";

import { FileDown } from "lucide-react";
import { Button } from "@/components/ui/button";

/** Downloads everything the page lists. DriveSense pages: for the client and fleets picked at the top. */
export function ExcelLink({ page, className }: { page: string; className?: string }) {
  return (
    <Button size="sm" variant="outline" className={className} asChild>
      <a
        href={`/api/v1/page-export?${new URLSearchParams({ page })}`}
        download
        title="Download everything on this page as an Excel file"
      >
        <FileDown /> <span className="max-sm:sr-only">Export Excel</span>
      </a>
    </Button>
  );
}
