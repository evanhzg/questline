-- Challenge counts per game mode, for example {"mp": 12, "dmz": 40}.
ALTER TABLE "Progress" ADD COLUMN "counts" JSONB NOT NULL DEFAULT '{}';
