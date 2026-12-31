-- The functions that are paused on Settings, Live functions. For the whole app, so only the system context may use it.
CREATE TABLE "PausedFunction" (
    "key" TEXT NOT NULL,
    "changedBy" TEXT NOT NULL,
    "changedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PausedFunction_pkey" PRIMARY KEY ("key")
);
ALTER TABLE "PausedFunction" ENABLE ROW LEVEL SECURITY;
CREATE POLICY system_only ON "PausedFunction" USING (app_bypass()) WITH CHECK (app_bypass());
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "PausedFunction" TO fieldserve_app;
-- Live pictures for the bots cost the SIM data of every vehicle, so they start only when somebody presses Play.
INSERT INTO "PausedFunction" ("key", "changedBy") VALUES ('bot-live', 'Core9');
