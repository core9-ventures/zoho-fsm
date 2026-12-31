-- Trend analysis: how many alerts of each type a vehicle had on a day (Pakistan), with the count per hour.
CREATE TABLE "AlertDay" (
    "companyId" TEXT NOT NULL,
    "vehicleId" TEXT NOT NULL,
    "day" DATE NOT NULL,
    "type" TEXT NOT NULL,
    "count" INTEGER NOT NULL,
    "hours" INTEGER[] NOT NULL,
    CONSTRAINT "AlertDay_pkey" PRIMARY KEY ("vehicleId", "day", "type")
);
CREATE INDEX "AlertDay_companyId_day_idx" ON "AlertDay"("companyId", "day");
ALTER TABLE "AlertDay" ADD CONSTRAINT "AlertDay_companyId_fkey"
    FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "AlertDay" ADD CONSTRAINT "AlertDay_vehicleId_fkey"
    FOREIGN KEY ("vehicleId") REFERENCES "Vehicle"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AlertDay" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "AlertDay"
    USING (app_bypass() OR "companyId" = app_company_id())
    WITH CHECK (app_bypass() OR "companyId" = app_company_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "AlertDay" TO fieldserve_app;

-- The days whose alerts were read for this vehicle. A day outside them is unknown, not "no alerts".
ALTER TABLE "TowerVehicle" ADD COLUMN "trendFrom" DATE;
ALTER TABLE "TowerVehicle" ADD COLUMN "trendTo" DATE;
ALTER TABLE "TowerVehicle" ADD COLUMN "trendReadAt" TIMESTAMPTZ(3);