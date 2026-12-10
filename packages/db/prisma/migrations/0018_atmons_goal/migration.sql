-- 5.4: the goal the All the Mons pathfinder routes toward: "all", "chapter:<id>" or "quest:<id>".
-- The website and `/ql next` in game both read it.
ALTER TABLE "Account" ADD COLUMN "atmonsGoal" TEXT NOT NULL DEFAULT 'all';
