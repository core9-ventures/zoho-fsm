/** Runs once when the web server starts: the saved connections must be there before the first page is asked for. */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs" && process.env.NEXT_PHASE !== "phase-production-build") {
    const { startConnections } = await import("@/modules/connections/connections.store");
    await startConnections();
  }
}
