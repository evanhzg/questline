-- 5.9: Questline Link reports a linked player's situation, and the server's recipe graph.
-- `MinecraftSituation` and `RecipeExport` belong to an account (row-level security). `PackRecipe` and
-- `PackTag` are shared game data like the walkthrough (no account, read-only for the app): the runner
-- writes them from a complete export of the owner's server.
CREATE TABLE "MinecraftSituation" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "playerUuid" TEXT NOT NULL,
    "playerName" TEXT NOT NULL,
    "inventory" JSONB,
    "inventoryAt" TIMESTAMP(3),
    "dimension" TEXT,
    "chunkX" INTEGER,
    "chunkZ" INTEGER,
    "dimensionAt" TIMESTAMP(3),
    "pokedex" JSONB,
    "pokedexAt" TIMESTAMP(3),
    "recipes" JSONB,
    "recipesAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MinecraftSituation_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "MinecraftSituation_accountId_playerUuid_key" ON "MinecraftSituation"("accountId", "playerUuid");

ALTER TABLE "MinecraftSituation" ADD CONSTRAINT "MinecraftSituation_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "RecipeExport" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "exportId" TEXT NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "packVersion" TEXT,
    "part" INTEGER NOT NULL,
    "parts" INTEGER NOT NULL,
    "data" JSONB NOT NULL,
    "appliedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RecipeExport_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "RecipeExport_accountId_exportId_part_key" ON "RecipeExport"("accountId", "exportId", "part");
CREATE INDEX "RecipeExport_accountId_createdAt_idx" ON "RecipeExport"("accountId", "createdAt");

ALTER TABLE "RecipeExport" ADD CONSTRAINT "RecipeExport_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "PackRecipe" (
    "id" TEXT NOT NULL,
    "packId" TEXT NOT NULL,
    "recipe" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "output" TEXT NOT NULL,
    "count" INTEGER NOT NULL,
    "ingredients" JSONB NOT NULL,

    CONSTRAINT "PackRecipe_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PackRecipe_packId_recipe_key" ON "PackRecipe"("packId", "recipe");
CREATE INDEX "PackRecipe_packId_output_idx" ON "PackRecipe"("packId", "output");

ALTER TABLE "PackRecipe" ADD CONSTRAINT "PackRecipe_packId_fkey" FOREIGN KEY ("packId") REFERENCES "KnowledgePack"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "PackTag" (
    "id" TEXT NOT NULL,
    "packId" TEXT NOT NULL,
    "tag" TEXT NOT NULL,
    "items" JSONB NOT NULL,

    CONSTRAINT "PackTag_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PackTag_packId_tag_key" ON "PackTag"("packId", "tag");

ALTER TABLE "PackTag" ADD CONSTRAINT "PackTag_packId_fkey" FOREIGN KEY ("packId") REFERENCES "KnowledgePack"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "MinecraftSituation" ENABLE ROW LEVEL SECURITY;
CREATE POLICY by_account ON "MinecraftSituation" FOR ALL
  USING ("accountId" = app_setting('account_id'))
  WITH CHECK ("accountId" = app_setting('account_id'));

ALTER TABLE "RecipeExport" ENABLE ROW LEVEL SECURITY;
CREATE POLICY by_account ON "RecipeExport" FOR ALL
  USING ("accountId" = app_setting('account_id'))
  WITH CHECK ("accountId" = app_setting('account_id'));

-- Shared game data is read-only for the app (sql/app-role.sql says the same for the next run of
-- deploy/app-role.sh; this covers a server where that already ran).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'questline_app') THEN
    REVOKE INSERT, UPDATE, DELETE ON "PackRecipe", "PackTag" FROM questline_app;
  END IF;
END
$$;
