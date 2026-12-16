import { publicRoute } from "@/lib/api";
import { appReleasesService } from "@/modules/app-releases";

export const dynamic = "force-dynamic";

/**
 * GET /api/v1/app/latest — the newest Android app version (no sign-in: the app checks before and after it).
 * Answers { release: null } when none was published.
 */
export const GET = publicRoute({ rateLimitPerMinute: 60 }, async () => ({ release: await appReleasesService.latest() }));
