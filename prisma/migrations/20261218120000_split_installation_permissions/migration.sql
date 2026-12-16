-- Installations, Device stock and the Live map now have their own rights. Custom roles keep the access they had:
-- each workOrders:X also gives installations:X and devices:X, and dispatch:view also gives liveMap:view.
UPDATE "CustomRole" AS r
SET "permissions" = (
  SELECT COALESCE(jsonb_agg(DISTINCT p ORDER BY p), '[]'::jsonb)
  FROM (
    SELECT jsonb_array_elements_text(r."permissions"::jsonb) AS p
    UNION
    SELECT replace(e, 'workOrders:', 'installations:')
    FROM jsonb_array_elements_text(r."permissions"::jsonb) AS e
    WHERE e IN ('workOrders:view', 'workOrders:create', 'workOrders:edit', 'workOrders:delete')
    UNION
    SELECT replace(e, 'workOrders:', 'devices:')
    FROM jsonb_array_elements_text(r."permissions"::jsonb) AS e
    WHERE e IN ('workOrders:view', 'workOrders:create', 'workOrders:edit', 'workOrders:delete')
    UNION
    SELECT 'liveMap:view'
    FROM jsonb_array_elements_text(r."permissions"::jsonb) AS e
    WHERE e = 'dispatch:view'
  ) AS all_permissions
)
WHERE jsonb_typeof(r."permissions"::jsonb) = 'array';
