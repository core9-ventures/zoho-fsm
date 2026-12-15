-- "Removal" records fill in the Megatech device automatically, so every company gets it in its lists
-- (the office can rename or turn it off like any other entry). Companies that already have it are left alone.
INSERT INTO "DeviceOption" ("id", "companyId", "group", "name", "sortOrder", "updatedAt")
SELECT 'dopt' || md5(c."id" || v."grp" || v."nm"), c."id", v."grp", v."nm",
       COALESCE((SELECT MAX(o."sortOrder") FROM "DeviceOption" o WHERE o."companyId" = c."id" AND o."group" = v."grp"), 0) + 1,
       CURRENT_TIMESTAMP
FROM "Company" c
CROSS JOIN (VALUES ('MODEL', 'Megatech Device'), ('TYPE', 'Megatech')) AS v("grp", "nm")
WHERE EXISTS (SELECT 1 FROM "DeviceOption" x WHERE x."companyId" = c."id" AND x."group" = v."grp")
ON CONFLICT DO NOTHING;
