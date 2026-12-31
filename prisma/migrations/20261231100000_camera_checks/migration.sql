-- The camera bot: once a day it looks at the newest pictures of every vehicle. One row per camera, with the latest answer.
CREATE TABLE "CameraCheck" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "vehicleId" TEXT NOT NULL,
    "channel" INTEGER NOT NULL,
    "view" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "takenAt" TIMESTAMPTZ(3) NOT NULL,
    "checkedAt" TIMESTAMPTZ(3) NOT NULL,
    "since" TIMESTAMPTZ(3) NOT NULL,
    "picture" TEXT,
    "review" TEXT,
    "reviewedAt" TIMESTAMPTZ(3),
    "reviewedByName" TEXT,
    CONSTRAINT "CameraCheck_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "CameraCheck_vehicleId_channel_key" ON "CameraCheck"("vehicleId", "channel");
CREATE INDEX "CameraCheck_companyId_state_idx" ON "CameraCheck"("companyId", "state");
ALTER TABLE "CameraCheck" ADD CONSTRAINT "CameraCheck_companyId_fkey"
    FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CameraCheck" ADD CONSTRAINT "CameraCheck_vehicleId_fkey"
    FOREIGN KEY ("vehicleId") REFERENCES "Vehicle"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CameraCheck" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "CameraCheck"
    USING (app_bypass() OR "companyId" = app_company_id())
    WITH CHECK (app_bypass() OR "companyId" = app_company_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "CameraCheck" TO fieldserve_app;

-- The day ("YYYY-MM-DD", Pakistan) the cameras were last looked at, and why not when they were not.
ALTER TABLE "TowerVehicle" ADD COLUMN "cameraDay" TEXT;
ALTER TABLE "TowerVehicle" ADD COLUMN "cameraTriedAt" TIMESTAMPTZ(3);
ALTER TABLE "TowerVehicle" ADD COLUMN "cameraNote" TEXT;
