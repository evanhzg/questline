-- 3.4.1: paint what is taken. The template and the changed dates now hold "work" and "busy"
-- (unavailable) windows; every unpainted half-hour is free, within the play hours. The packer's
-- tuning lives on the account, and a task can be pinned to days and hours.

ALTER TABLE "Account" ADD COLUMN "planner" JSONB NOT NULL DEFAULT '{}';

ALTER TABLE "Task"
  ADD COLUMN "planWeekdays" INTEGER[] NOT NULL DEFAULT ARRAY[]::INTEGER[],
  ADD COLUMN "planFromMin" INTEGER,
  ADD COLUMN "planToMin" INTEGER;

-- Play hours that cover the free time each account painted, so its plan stays the same.
UPDATE "Account" a
SET "planner" = jsonb_build_object('playFromMin', f.lo, 'playToMin', f.hi)
FROM (
  SELECT "accountId", min(lo) AS lo, max(hi) AS hi FROM (
    SELECT "accountId", "startMin" AS lo, "endMin" AS hi FROM "AvailabilityRule" WHERE "kind" = 'free'
    UNION ALL
    SELECT d."accountId", (e->>'startMin')::int, (e->>'endMin')::int
    FROM "AvailabilityDay" d, jsonb_array_elements(d."windows") e
    WHERE jsonb_typeof(d."windows") = 'array' AND e->>'kind' = 'free'
  ) w GROUP BY "accountId"
) f
WHERE a."id" = f."accountId" AND f.lo < f.hi;

-- The template: for each account that has one, the half-hours that were neither free nor work become busy.
INSERT INTO "AvailabilityRule" ("id", "accountId", "weekday", "startMin", "endMin", "kind")
SELECT 'r' || substr(md5(random()::text || clock_timestamp()::text || "accountId" || wd || grp), 1, 24),
       "accountId", wd, min(s) * 30, (max(s) + 1) * 30, 'busy'
FROM (
  SELECT a."accountId", wd, s, s - row_number() OVER (PARTITION BY a."accountId", wd ORDER BY s) AS grp
  FROM (SELECT DISTINCT "accountId" FROM "AvailabilityRule") a
  CROSS JOIN generate_series(0, 6) wd
  CROSS JOIN generate_series(0, 47) s
  WHERE NOT EXISTS (
    SELECT 1 FROM "AvailabilityRule" r
    WHERE r."accountId" = a."accountId" AND r."weekday" = wd
      AND r."startMin" <= s * 30 AND r."endMin" > s * 30
  )
) runs
GROUP BY "accountId", wd, grp;

DELETE FROM "AvailabilityRule" WHERE "kind" = 'free';

-- Changed dates: keep their work, and make what was not free or work busy ("Busy all day" included).
UPDATE "AvailabilityDay" d
SET "windows" = sub.w
FROM (
  SELECT d2."id", COALESCE(jsonb_agg(x ORDER BY (x->>'startMin')::int), '[]'::jsonb) AS w
  FROM "AvailabilityDay" d2
  CROSS JOIN LATERAL (
    SELECT e AS x FROM jsonb_array_elements(d2."windows") e WHERE e->>'kind' = 'work'
    UNION ALL
    SELECT jsonb_build_object('startMin', min(s) * 30, 'endMin', (max(s) + 1) * 30, 'kind', 'busy')
    FROM (
      SELECT s, s - row_number() OVER (ORDER BY s) AS g
      FROM generate_series(0, 47) s
      WHERE NOT EXISTS (
        SELECT 1 FROM jsonb_array_elements(d2."windows") e
        WHERE (e->>'startMin')::int <= s * 30 AND (e->>'endMin')::int > s * 30
      )
    ) q
    GROUP BY g
  ) l
  WHERE jsonb_typeof(d2."windows") = 'array'
  GROUP BY d2."id"
) sub
WHERE d."id" = sub."id";
