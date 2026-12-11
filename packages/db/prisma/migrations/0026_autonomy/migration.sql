-- 7.1: autonomy levels per area, locked tasks, subtasks, and the area of each proposal.
ALTER TABLE "Account" ADD COLUMN     "autonomy" JSONB NOT NULL DEFAULT '{}';

ALTER TABLE "Proposal" ADD COLUMN     "area" TEXT;

ALTER TABLE "Task" ADD COLUMN     "locked" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "parentId" TEXT;

CREATE INDEX "Proposal_accountId_area_createdAt_idx" ON "Proposal"("accountId", "area", "createdAt");

ALTER TABLE "Task" ADD CONSTRAINT "Task_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "Task"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- The areas of the proposals made before 7.1, so acceptance per area counts them.
-- The nightly goals belong to the planner.
UPDATE "Proposal" SET "area" = 'planner' WHERE "ops"->>'kind' = 'block_goals';
-- The tailored walkthrough belongs to its pack's game.
UPDATE "Proposal" p SET "area" = 'game:' || k."gameKey"
  FROM "KnowledgePack" k
  WHERE p."ops"->>'kind' = 'atmons-tailor' AND k."id" = p."ops"->>'packId';
-- Suggested tasks: the first task's game, else its project, else the planner.
UPDATE "Proposal" SET "area" = COALESCE(
    'game:' || NULLIF("ops"->'changes'->0->'task'->>'gameKey', ''),
    'project:' || NULLIF("ops"->'changes'->0->'task'->>'project', ''),
    'planner')
  WHERE "area" IS NULL AND "ops"->>'kind' IS NULL AND jsonb_typeof("ops"->'changes') = 'array';
