"use client";

import { ThemeProvider } from "next-themes";
import { ExplainLayer } from "@/components/explain-layer";
import { Motion } from "@/components/motion";
import { Toaster } from "@/components/ui/sonner";

export function Providers({ children }: { children: React.ReactNode }) {
  return (
    <ThemeProvider attribute="class" defaultTheme="dark" enableSystem disableTransitionOnChange>
      {children}
      <ExplainLayer />
      <Motion />
      <Toaster richColors position="top-right" />
    </ThemeProvider>
  );
}
