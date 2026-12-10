-- 5.8: the pack's items and the builds library. Both are shared game data like the walkthrough (no
-- account, no row-level security). `PackItem` is read from the pack's files by `quests:import`: each
-- item's English name, one recipe, and whether the pack's KubeJS scripts name it. `PackBuild` holds the
-- builds the owner accepted, written by the runner: the AI's drafts wait in Proposal (the owner's
-- account) until then.
CREATE TABLE "PackItem" (
    "id" TEXT NOT NULL,
    "packId" TEXT NOT NULL,
    "item" TEXT NOT NULL,
    "name" TEXT,
    "recipe" JSONB,
    "scripted" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "PackItem_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PackItem_packId_item_key" ON "PackItem"("packId", "item");

ALTER TABLE "PackItem" ADD CONSTRAINT "PackItem_packId_fkey" FOREIGN KEY ("packId") REFERENCES "KnowledgePack"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "PackBuild" (
    "id" TEXT NOT NULL,
    "packId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "chapter" TEXT NOT NULL,
    "step" TEXT NOT NULL,
    "content" JSONB NOT NULL,
    "proposalId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PackBuild_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PackBuild_packId_key_key" ON "PackBuild"("packId", "key");
CREATE INDEX "PackBuild_packId_chapter_idx" ON "PackBuild"("packId", "chapter");

ALTER TABLE "PackBuild" ADD CONSTRAINT "PackBuild_packId_fkey" FOREIGN KEY ("packId") REFERENCES "KnowledgePack"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Shared game data is read-only for the app (sql/app-role.sql says the same for the next run of
-- deploy/app-role.sh; this covers a server where that already ran).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'questline_app') THEN
    REVOKE INSERT, UPDATE, DELETE ON "PackItem", "PackBuild" FROM questline_app;
  END IF;
END
$$;
