/** App version (from package.json, set at build time in next.config.ts). */
/** Shown without a trailing ".0" patch number: 1.0.0 appears as 1.0. */
export const APP_VERSION = (process.env.NEXT_PUBLIC_APP_VERSION ?? "dev").replace(/\.0$/, "");
