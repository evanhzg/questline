-- 5.17: pathfinder goal per Minecraft pack ("atmons", "vanilla", "atm10tts", "homestead", "allofcreate").
-- `atmonsGoal` stays for backward compatibility; `mcGoals` maps gameKey -> goal string.
ALTER TABLE "Account" ADD COLUMN "mcGoals" JSONB NOT NULL DEFAULT '{}';
