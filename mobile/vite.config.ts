import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const here = path.dirname(fileURLToPath(import.meta.url));

const { version } = JSON.parse(readFileSync(path.join(here, "package.json"), "utf8")) as { version: string };

// The server the app talks to is set at build time (see .env.example).
export default defineConfig({
  plugins: [react(), tailwindcss()],
  // The app version (from mobile/package.json) shown on the sign-in and account screens.
  define: { __APP_VERSION__: JSON.stringify(version) },
  // The hooks shared with the web app (../src/lib/use-*-autofill.ts) import "react" from the web app's own
  // node_modules, which is a second copy of React next to this folder's. With two copies the bundle holds two
  // Reacts, and those hooks crash on the phone with "Cannot read properties of null (reading 'useState')".
  // Pointing every "react" and "react-dom" import (also the ones inside ../src) at this folder's copy fixes it.
  resolve: {
    alias: [
      { find: /^react$/, replacement: path.join(here, "node_modules/react") },
      { find: /^react\/(.*)$/, replacement: path.join(here, "node_modules/react/$1") },
      { find: /^react-dom$/, replacement: path.join(here, "node_modules/react-dom") },
      { find: /^react-dom\/(.*)$/, replacement: path.join(here, "node_modules/react-dom/$1") },
      // The server's shared schemas (zod) live in ../src and import each other as "@/...".
      { find: /^@\//, replacement: path.resolve(here, "../src") + "/" },
    ],
  },
  // Tailwind runs as a Vite plugin here; do not load the web app's PostCSS config from the parent folder.
  css: { postcss: { plugins: [] } },
  // `VITE_READABLE=1 node scripts/build-apk.mjs` builds an APK with readable names in error messages (for finding a crash).
  build: { minify: process.env.VITE_READABLE ? false : undefined },
  server: { port: 5173, host: true, fs: { allow: [path.resolve(here, "..")] } },
});
