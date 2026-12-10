-- 5.11: builds in 3D. `PackBlock`, `PackTexture` and `PackStructure` are shared game data like the
-- builds library (no account, read-only for the app): the import writes the blocks and textures from the
-- pack's jars, and the runner writes the structures. `StructureUpload` belongs to an account (row-level
-- security): the owner's uploaded files and in-game captures, waiting for the runner.
CREATE TABLE "PackBlock" (
    "id" TEXT NOT NULL,
    "packId" TEXT NOT NULL,
    "block" TEXT NOT NULL,
    "look" JSONB NOT NULL,

    CONSTRAINT "PackBlock_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PackBlock_packId_block_key" ON "PackBlock"("packId", "block");

ALTER TABLE "PackBlock" ADD CONSTRAINT "PackBlock_packId_fkey" FOREIGN KEY ("packId") REFERENCES "KnowledgePack"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "PackTexture" (
    "id" TEXT NOT NULL,
    "packId" TEXT NOT NULL,
    "path" TEXT NOT NULL,
    "png" BYTEA NOT NULL,

    CONSTRAINT "PackTexture_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PackTexture_packId_path_key" ON "PackTexture"("packId", "path");

ALTER TABLE "PackTexture" ADD CONSTRAINT "PackTexture_packId_fkey" FOREIGN KEY ("packId") REFERENCES "KnowledgePack"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "PackStructure" (
    "id" TEXT NOT NULL,
    "packId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "content" JSONB NOT NULL,
    "source" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PackStructure_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PackStructure_packId_key_key" ON "PackStructure"("packId", "key");

ALTER TABLE "PackStructure" ADD CONSTRAINT "PackStructure_packId_fkey" FOREIGN KEY ("packId") REFERENCES "KnowledgePack"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "StructureUpload" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "packId" TEXT NOT NULL,
    "buildKey" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "label" TEXT,
    "content" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "publishedAt" TIMESTAMP(3),

    CONSTRAINT "StructureUpload_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "StructureUpload_accountId_status_idx" ON "StructureUpload"("accountId", "status");

ALTER TABLE "StructureUpload" ADD CONSTRAINT "StructureUpload_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "StructureUpload" ENABLE ROW LEVEL SECURITY;
CREATE POLICY by_account ON "StructureUpload" FOR ALL
  USING ("accountId" = app_setting('account_id'))
  WITH CHECK ("accountId" = app_setting('account_id'));

-- Shared game data is read-only for the app (sql/app-role.sql says the same for the next run of
-- deploy/app-role.sh; this covers a server where that already ran).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'questline_app') THEN
    REVOKE INSERT, UPDATE, DELETE ON "PackBlock", "PackTexture", "PackStructure" FROM questline_app;
  END IF;
END
$$;
