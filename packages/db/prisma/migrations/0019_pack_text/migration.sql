-- 5.5: the quest book's text in other languages. Shared game data like the pack's nodes (no account,
-- no row-level security): one row per pack, language and key, where the key is the pack's own language
-- key ("quest.<ID>.title", "quest.<ID>.quest_desc", ...). English rows are the source. Other languages
-- come from the pack's own language files ("pack") or from the AI ("ai"); an entry the AI could not
-- translate within the rules is kept as "failed" with a count, so it is not asked again for ever.
CREATE TABLE "PackText" (
    "id" TEXT NOT NULL,
    "packId" TEXT NOT NULL,
    "lang" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "tries" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PackText_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PackText_packId_lang_key_key" ON "PackText"("packId", "lang", "key");
CREATE INDEX "PackText_packId_lang_idx" ON "PackText"("packId", "lang");

ALTER TABLE "PackText" ADD CONSTRAINT "PackText_packId_fkey" FOREIGN KEY ("packId") REFERENCES "KnowledgePack"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
