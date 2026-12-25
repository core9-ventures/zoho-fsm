-- Control tower: vehicle health, safety alerts and safety follow-ups.
CREATE TABLE "TowerVehicle" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "vehicleId" TEXT NOT NULL,
    "found" BOOLEAN NOT NULL DEFAULT true,
    "lastSeenAt" TIMESTAMPTZ(3),
    "lastAlertAt" TIMESTAMPTZ(3),
    "deviceId" TEXT,
    "checkedAt" TIMESTAMPTZ(3),
    "alertsReadAt" TIMESTAMPTZ(3),
    "checkError" TEXT,
    "outAt" TIMESTAMPTZ(3),
    "outReason" TEXT,
    "outUntil" DATE,
    "outByName" TEXT,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "TowerVehicle_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "TowerVehicle_vehicleId_key" ON "TowerVehicle"("vehicleId");
CREATE INDEX "TowerVehicle_companyId_idx" ON "TowerVehicle"("companyId");

CREATE TABLE "TowerAlert" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "vehicleId" TEXT NOT NULL,
    "alarmNo" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "at" TIMESTAMPTZ(3) NOT NULL,
    "location" TEXT,
    "status" TEXT NOT NULL DEFAULT 'NEW',
    "reviewedAt" TIMESTAMPTZ(3),
    "reviewedByName" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "TowerAlert_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "TowerAlert_vehicleId_alarmNo_key" ON "TowerAlert"("vehicleId", "alarmNo");
CREATE INDEX "TowerAlert_companyId_type_at_idx" ON "TowerAlert"("companyId", "type", "at");
CREATE INDEX "TowerAlert_companyId_status_at_idx" ON "TowerAlert"("companyId", "status", "at");

CREATE TABLE "TowerCase" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "vehicleId" TEXT NOT NULL,
    "stage" TEXT NOT NULL DEFAULT 'OPENED',
    "outcome" TEXT,
    "note" TEXT,
    "byName" TEXT,
    "openedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closedAt" TIMESTAMPTZ(3),
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "TowerCase_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "TowerCase_companyId_closedAt_idx" ON "TowerCase"("companyId", "closedAt");
-- One open follow-up per vehicle.
CREATE UNIQUE INDEX "TowerCase_one_open" ON "TowerCase"("vehicleId") WHERE "closedAt" IS NULL;
ALTER TABLE "TowerVehicle" ADD CONSTRAINT "TowerVehicle_companyId_fkey"
    FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "TowerVehicle" ADD CONSTRAINT "TowerVehicle_vehicleId_fkey"
    FOREIGN KEY ("vehicleId") REFERENCES "Vehicle"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "TowerVehicle" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "TowerVehicle"
    USING (app_bypass() OR "companyId" = app_company_id())
    WITH CHECK (app_bypass() OR "companyId" = app_company_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "TowerVehicle" TO fieldserve_app;
ALTER TABLE "TowerAlert" ADD CONSTRAINT "TowerAlert_companyId_fkey"
    FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "TowerAlert" ADD CONSTRAINT "TowerAlert_vehicleId_fkey"
    FOREIGN KEY ("vehicleId") REFERENCES "Vehicle"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "TowerAlert" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "TowerAlert"
    USING (app_bypass() OR "companyId" = app_company_id())
    WITH CHECK (app_bypass() OR "companyId" = app_company_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "TowerAlert" TO fieldserve_app;
ALTER TABLE "TowerCase" ADD CONSTRAINT "TowerCase_companyId_fkey"
    FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "TowerCase" ADD CONSTRAINT "TowerCase_vehicleId_fkey"
    FOREIGN KEY ("vehicleId") REFERENCES "Vehicle"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "TowerCase" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "TowerCase"
    USING (app_bypass() OR "companyId" = app_company_id())
    WITH CHECK (app_bypass() OR "companyId" = app_company_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "TowerCase" TO fieldserve_app;
