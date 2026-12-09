-- 3.6: check-ins. A block that was answered keeps when, the minutes really done and a note.
ALTER TABLE "Block"
  ADD COLUMN "checkedAt" TIMESTAMP(3),
  ADD COLUMN "doneMin" INTEGER,
  ADD COLUMN "checkNote" TEXT;
