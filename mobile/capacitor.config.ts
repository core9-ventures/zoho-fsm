import type { CapacitorConfig } from "@capacitor/cli";

// `pnpm apk` builds a debug APK with CAP_DEBUG=1: the app may then call a PC on the same Wi-Fi over plain http.
const debug = process.env.CAP_DEBUG === "1";

const config: CapacitorConfig = {
  appId: "ai.core9.fieldserve",
  appName: "FieldServe",
  webDir: "dist",
  android: { allowMixedContent: debug },
  server: { androidScheme: "https" },
  plugins: {
    // The phone database is not encrypted ("no-encryption"). Left on, the SQLite plugin still sets up an Android
    // Keystore key and encrypted settings when the app starts. After a reinstall Android restores those settings from
    // its backup but not the key, the setup fails, and every database call then fails with "CapacitorSQLitePlugin:
    // null": nothing is saved for offline use. Turning it off skips that setup.
    CapacitorSQLite: { androidIsEncryption: false },
  },
};

export default config;
