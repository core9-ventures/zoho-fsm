-- Logins of the other systems (DriveSense, Hetu, ADMS, AI model, Job Tracker), typed in on Settings, Connections.
-- "sealed" is encrypted by the app. Only the app's own system context may read this table, never a company's.
CREATE TABLE "Connection" (
    "key" TEXT NOT NULL,
    "sealed" TEXT NOT NULL,
    "changedBy" TEXT NOT NULL,
    "changedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "testedAt" TIMESTAMPTZ(3),
    "testOk" BOOLEAN,
    "testNote" TEXT,
    CONSTRAINT "Connection_pkey" PRIMARY KEY ("key")
);
ALTER TABLE "Connection" ENABLE ROW LEVEL SECURITY;
CREATE POLICY system_only ON "Connection" USING (app_bypass()) WITH CHECK (app_bypass());
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "Connection" TO fieldserve_app;
