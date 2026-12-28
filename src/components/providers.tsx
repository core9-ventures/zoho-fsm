"use client";

import { ThemeProvider } from "next-themes";
import { ExplainLayer } from "@/components/explain-layer";
import { Toaster } from "@/components/ui/sonner";

export function Providers({ children }: { children: React.ReactNode }) {
  return (
    <ThemeProvider attribute="class" defaultTheme="dark" enableSystem disableTransitionOnChange>
      {children}
      <ExplainLayer />
      <Toaster richColors position="top-right" />
    </ThemeProvider>
  );
}
