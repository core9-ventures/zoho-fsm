import { readFileSync } from "node:fs";
import type { NextConfig } from "next";

// The version shown on the sign-in and account pages comes from package.json, so it is changed in one place.
const { version } = JSON.parse(readFileSync("./package.json", "utf8")) as { version: string };

const nextConfig: NextConfig = {
  env: { NEXT_PUBLIC_APP_VERSION: version },
  // Loaded from node_modules at runtime instead of being bundled (worker threads / native-ish code).
  serverExternalPackages: ["pino", "bcryptjs", "sharp"],
  poweredByHeader: false,
  async headers() {
    return [
      {
        // The browser must always re-check the service worker file, or fixes to it never arrive.
        source: "/sw.js",
        headers: [
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Service-Worker-Allowed", value: "/" },
        ],
      },
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(self), geolocation=(self), microphone=(self)" },
        ],
      },
    ];
  },
};

export default nextConfig;
