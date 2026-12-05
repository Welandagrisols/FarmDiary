-- Link costs generated while logging an activity to the activity record.
-- Nullable and additive: existing costs remain unchanged.
-- If the database has guard_manager_labour_cost_writes(), apply the updated
-- labour-cost-permissions.sql first. The guard allows this migration to update
-- only activity_log_id while still protecting all financial fields.

ALTER TABLE public.costs
  ADD COLUMN IF NOT EXISTS activity_log_id TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'costs_activity_log_id_fkey'
      AND conrelid = 'public.costs'::regclass
  ) THEN
    ALTER TABLE public.costs
      ADD CONSTRAINT costs_activity_log_id_fkey
      FOREIGN KEY (activity_log_id)
      REFERENCES public.activity_logs(id)
      ON DELETE SET NULL
      NOT VALID;
  END IF;
END $$;

ALTER TABLE public.costs
  VALIDATE CONSTRAINT costs_activity_log_id_fkey;

-- Labour days can include half-days; integer storage would reject those values.
ALTER TABLE public.costs
  ALTER COLUMN days_worked TYPE NUMERIC USING days_worked::numeric;

CREATE INDEX IF NOT EXISTS costs_activity_log_id_idx
  ON public.costs (activity_log_id)
  WHERE activity_log_id IS NOT NULL;

-- Link old entries only where farm, season, block, date, description, and
-- amount agree. If a cost could match multiple activities, leave it unlinked.
WITH candidates AS (
  SELECT c.id AS cost_id, a.id AS log_id
  FROM public.costs c
  JOIN public.activity_logs a
    ON a.farm_id = c.farm_id
   AND a.season_id = c.season_id
   AND a.actual_date = c.cost_date
   AND a.section_id IS NOT DISTINCT FROM c.section_id
  WHERE c.activity_log_id IS NULL
    AND (
      (c.cost_category = 'Labor'
        AND a.labor_cost_kes > 0
        AND btrim(c.description) = 'Labor — ' || btrim(a.activity_name)
        AND c.amount_kes = a.labor_cost_kes)
      OR
      (c.cost_category = 'Inputs'
        AND EXISTS (
          SELECT 1
          FROM jsonb_array_elements(
            CASE
              WHEN jsonb_typeof(a.products_used) = 'array' THEN a.products_used
              ELSE '[]'::jsonb
            END
          ) p
          WHERE btrim(p ->> 'name') = btrim(c.description)
            AND (CASE
              WHEN p ->> 'total' ~ '^-?[0-9]+(\.[0-9]+)?$'
                THEN (p ->> 'total')::numeric
            END) = c.amount_kes
        ))
    )
), unambiguous AS (
  SELECT cost_id, min(log_id) AS log_id
  FROM candidates
  GROUP BY cost_id
  HAVING count(DISTINCT log_id) = 1
)
UPDATE public.costs c
SET activity_log_id = u.log_id
FROM unambiguous u
WHERE c.id = u.cost_id
  AND c.activity_log_id IS NULL;

SELECT
  count(*) FILTER (WHERE activity_log_id IS NOT NULL) AS linked_entries,
  count(*) FILTER (WHERE activity_log_id IS NULL AND cost_category IN ('Labor', 'Inputs')) AS unlinked_labour_and_input_entries
FROM public.costs;
