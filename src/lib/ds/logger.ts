import "server-only";
import { logger as fsmLogger } from "@/lib/logger";

/** FSM's logger, with every line marked as coming from the DriveSense service pages. */
export const logger = fsmLogger.child({ module: "ds" });
export type Logger = typeof logger;
