-- 5.6: the default walkthrough, a row per chapter of a pack. Shared game data like the pack's nodes (no
-- account, no row-level security): the same route for every player. `content` is what the rules built
-- from the quest book; `notes` holds the AI's additions that passed the validator, by step, each kept
-- only while its step is unchanged; `tries` counts runs whose notes were all turned down.
CREATE TABLE "PackWalkthrough" (
    "id" TEXT NOT NULL,
    "packId" TEXT NOT NULL,
    "chapter" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "content" JSONB NOT NULL,
    "notes" JSONB,
    "tries" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PackWalkthrough_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PackWalkthrough_packId_chapter_key" ON "PackWalkthrough"("packId", "chapter");
CREATE INDEX "PackWalkthrough_packId_position_idx" ON "PackWalkthrough"("packId", "position");

ALTER TABLE "PackWalkthrough" ADD CONSTRAINT "PackWalkthrough_packId_fkey" FOREIGN KEY ("packId") REFERENCES "KnowledgePack"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Shared game data is read-only for the app (sql/app-role.sql says the same for the next run of
-- deploy/app-role.sh; this covers a server where that already ran).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'questline_app') THEN
    REVOKE INSERT, UPDATE, DELETE ON "PackWalkthrough" FROM questline_app;
  END IF;
END
$$;
