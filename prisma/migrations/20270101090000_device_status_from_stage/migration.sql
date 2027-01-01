-- The DriveSense import set the stage of a device but not its stock status, so devices on a vehicle were counted as in
-- stock. Brings the two in step, by the rule of statusFromStage (src/lib/ds/devices-map.ts). A device linked to an FSM
-- installation keeps the status that installation gave it.
UPDATE "Device" AS d SET "status" = s."status", "updatedAt" = now()
FROM (
  SELECT "id", CASE
    WHEN lower("stage") LIKE '%install%' AND lower("stage") NOT LIKE '%uninstall%' THEN 'USED'
    WHEN lower(trim("stage")) = 'repaired' THEN 'FREE'
    WHEN lower("stage") ~ 'repair|remov|fault|damag|scrap|defect|dead|lost' THEN 'FAULTY'
    ELSE 'FREE' END AS "status"
  FROM "Device" WHERE trim(coalesce("stage", '')) <> ''
) AS s
WHERE d."id" = s."id" AND d."installationId" IS NULL AND d."assetId" IS NULL AND d."status" <> s."status";
