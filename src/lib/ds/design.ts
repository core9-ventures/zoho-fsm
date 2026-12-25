/**
 * Two looks on the same app: "classic" (the old DriveSense portal: violet on deep purple, Space Grotesk headings) and
 * "modern" (FieldServe's neutral look). Each person can switch (a cookie); otherwise the client's default (Admin ›
 * Brand) applies, and without either it is Classic. Light/dark works in both (the theme button).
 */
export const DESIGNS = [
  ["classic", "Classic"],
  ["modern", "Modern"],
] as const;
export type Design = (typeof DESIGNS)[number][0];
export const DESIGN_COOKIE = "ds_design";
export const DEFAULT_DESIGN: Design = "classic";
export const isDesign = (v: unknown): v is Design => DESIGNS.some(([k]) => k === v);
