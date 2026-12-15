-- Device type on a record (Core9 by default; the office edits the list) and the office-edited dropdown lists.
ALTER TABLE "Installation" ADD COLUMN "deviceBrand" TEXT NOT NULL DEFAULT 'Core9';

CREATE TABLE "DeviceOption" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "group" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" TEXT,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "updatedById" TEXT,
    "deletedAt" TIMESTAMPTZ(3),

    CONSTRAINT "DeviceOption_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "DeviceOption_companyId_group_name_key" ON "DeviceOption"("companyId", "group", "name");
CREATE INDEX "DeviceOption_companyId_group_sortOrder_idx" ON "DeviceOption"("companyId", "group", "sortOrder");
ALTER TABLE "DeviceOption" ADD CONSTRAINT "DeviceOption_companyId_fkey"
    FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "DeviceOption" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "DeviceOption"
    USING (app_bypass() OR "companyId" = app_company_id())
    WITH CHECK (app_bypass() OR "companyId" = app_company_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "DeviceOption" TO fieldserve_app;

-- Every company starts with the lists the forms always had (device models) and Core9 / Others (device types).
INSERT INTO "DeviceOption" ("id", "companyId", "group", "name", "sortOrder", "updatedAt")
SELECT 'dopt' || md5(c."id" || v."grp" || v."nm"), c."id", v."grp", v."nm", v."ord", CURRENT_TIMESTAMP
FROM "Company" c
CROSS JOIN (VALUES
    ('MODEL', 'DMS camera', 1), ('MODEL', 'GPS tracker', 2), ('MODEL', 'Dashcam', 3), ('MODEL', 'Temperature sensor kit', 4),
    ('TYPE', 'Core9', 1), ('TYPE', 'Others', 2)
) AS v("grp", "nm", "ord");
