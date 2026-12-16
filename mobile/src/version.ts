declare const __APP_VERSION__: string;

/** The full app version ("1.0.0"), from mobile/package.json at build time. Used to compare with the newest release. */
export const FULL_VERSION: string = typeof __APP_VERSION__ === "string" ? __APP_VERSION__ : "0.0.0";

/** App version, from mobile/package.json at build time. */
/** Shown without a trailing ".0" patch number: 1.0.0 appears as 1.0. */
export const APP_VERSION: string = (typeof __APP_VERSION__ === "string" ? __APP_VERSION__ : "dev").replace(/\.0$/, "");
