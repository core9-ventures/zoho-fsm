/**
 * Where to go after signing in: only a page of this app. The browser reads "/\\evil.com" and "//evil.com" as another
 * website, so the address is resolved the way a browser does it before it is trusted.
 */
export function safePath(to: string, fallback = "/"): string {
  if (!to.startsWith("/")) return fallback;
  try {
    const url = new URL(to, "http://app.invalid");
    return url.origin === "http://app.invalid" ? url.pathname + url.search + url.hash : fallback;
  } catch {
    return fallback;
  }
}
