/**
 * Three looks on the same app: "future" (the default: deep navy, violet to cyan light), "classic" (the old DriveSense
 * portal: violet on deep purple) and "modern" (FieldServe's plain look). Each person can switch (a cookie); otherwise
 * the client's default (Admin › Brand) applies, and without either it is Futuristic. Technicians always get the plain
 * look (plainFor). Light/dark works in all of them (the theme button).
 */
export const DESIGNS = [
  ["future", "Futuristic", "office"],
  ["classic", "Classic", "old portal"],
  ["modern", "Modern", "plain"],
] as const;
export type Design = (typeof DESIGNS)[number][0];
export const DESIGN_COOKIE = "ds_design";
export const DEFAULT_DESIGN: Design = "future";
/** People in the field work on a phone in daylight: a plain screen, whatever design is chosen. */
export const plainFor = (role: string, view: "tech" | "admin" | null | undefined) =>
  view === "tech" || ["TECHNICIAN", "GATE_STAFF", "STANDARD_USER"].includes(role);
export const isDesign = (v: unknown): v is Design => DESIGNS.some(([k]) => k === v);
