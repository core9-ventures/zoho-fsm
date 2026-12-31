import { readFileSync } from "node:fs";
import type { NextConfig } from "next";

// The version shown on the sign-in and account pages comes from package.json, so it is changed in one place.
const { version } = JSON.parse(readFileSync("./package.json", "utf8")) as { version: string };

const nextConfig: NextConfig = {
  env: { NEXT_PUBLIC_APP_VERSION: version },
  // Loaded from node_modules at runtime instead of being bundled (worker threads / native-ish code).
  serverExternalPackages: ["pino", "bcryptjs", "sharp", "tesseract.js", "@tesseract.js-data/eng", "mssql", "onnxruntime-web"],
  poweredByHeader: false,
  experimental: {
    // The middleware (CORS for /api/v1) sees every request body, and Next.js cuts it off at 10 MB by default. A larger
    // upload (an APK of about 14 MB, a video up to MAX_VIDEO_MB) then arrives broken: "Send the file as multipart/form-data".
    middlewareClientMaxBodySize: "500mb",
  },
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
        // Pages only: files and logos send a stricter rule of their own.
        source: "/((?!api/).*)",
        headers: [{ key: "Content-Security-Policy", value: "frame-ancestors 'none'; base-uri 'self'; object-src 'none'" }],
      },
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Strict-Transport-Security", value: "max-age=31536000" },
          { key: "Permissions-Policy", value: "camera=(self), geolocation=(self), microphone=(self)" },
        ],
      },
    ];
  },
};

export default nextConfig;
