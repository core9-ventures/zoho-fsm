import "server-only";
import { systemDb } from "./db";
import { liveFunction, type LiveFunctionKey } from "./live-functions";
import { logger } from "./logger";

/** Is this function paused on Settings, Live functions? Read each time, so that a change counts at once, also in the worker. */
export const isPaused = async (key: LiveFunctionKey) => !!(await systemDb("paused functions").pausedFunction.findUnique({ where: { key } }));

/** Runs a job of the worker, unless it is paused. */
export async function unlessPaused(key: LiveFunctionKey, run: () => Promise<unknown>): Promise<void> {
  if (await isPaused(key)) logger.info({ job: liveFunction(key)?.name }, "worker.paused");
  else await run();
}
