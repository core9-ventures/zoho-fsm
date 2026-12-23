import "server-only";
import { z } from "zod";

/** Server environment, validated once at startup. Import only from server code. */
const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  DATABASE_URL: z.string().url(),
  AUTH_SECRET: z.string().min(32, "AUTH_SECRET must be at least 32 characters"),
  JWT_SECRET: z.string().min(32, "JWT_SECRET must be at least 32 characters"),
  ACCESS_TOKEN_TTL_MINUTES: z.coerce.number().int().positive().default(15),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(14),
  UPLOAD_DIR: z.string().default("./uploads"),
  MAX_UPLOAD_MB: z.coerce.number().int().min(1).max(100).default(10),
  /** Largest photo accepted as input: it is shrunk on the server, so the limit is generous. */
  MAX_PHOTO_MB: z.coerce.number().int().min(1).max(100).default(25),
  /** Videos are much larger than photos and documents. */
  MAX_VIDEO_MB: z.coerce.number().int().min(1).max(500).default(50),
  /**
   * DriveSense API for the Non Dedicated (ND) dropdowns: plants, transporters and the vehicles on today's trips. The
   * address is the one the DriveSense web app uses (ending in /api/). The user is a DriveSense account that can see
   * the ND data. Leave all three empty to use the dummy data.
   */
  DRIVESENSE_API_URL: z.string().url().optional().or(z.literal("").transform(() => undefined)),
  DRIVESENSE_USERNAME: z.string().optional(),
  DRIVESENSE_PASSWORD: z.string().optional(),
  /**
   * Hetu (the device platform DriveSense copies its alerts from, "vehicle-openapi"). When set, the ND test, Zero alerts
   * and Tamper watch read the alerts and their photo/video counts straight from Hetu (no DriveSense sync delay); trips,
   * plants, transporters and the team's tamper marks still come from DriveSense. Only HETU_API_URL is needed: the
   * token is borrowed from DriveSense (its sync keeps it fresh). HETU_APP_CID/SECRET are optional, for FieldServe's
   * own sign-in instead. HETU_API_URL ends in /vehicle-openapi/; HETU_LOGIN_PATH defaults to sys/login.
   */
  HETU_API_URL: z.string().url().optional().or(z.literal("").transform(() => undefined)),
  HETU_LOGIN_PATH: z.string().optional(),
  HETU_APP_CID: z.string().optional(),
  HETU_APP_SECRET: z.string().optional(),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace"]).default("info"),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  const issues = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
  throw new Error(`Invalid environment: ${issues}`);
}

export const env = parsed.data;
export const isProd = env.NODE_ENV === "production";
