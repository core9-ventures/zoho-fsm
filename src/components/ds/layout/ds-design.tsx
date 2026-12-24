"use client";

import { useEffect } from "react";
import type { Design } from "@/lib/ds/design";

/**
 * Marks <html> with the design (Classic or Modern), so dialogs and menus that render outside the layout root pick up
 * the same look. See app/(dashboard)/design.css.
 */
export function DsDesign({ design }: { design: Design }) {
  useEffect(() => {
    const html = document.documentElement;
    html.dataset.dsDesign = design;
    return () => {
      delete html.dataset.dsDesign;
    };
  }, [design]);
  return null;
}
