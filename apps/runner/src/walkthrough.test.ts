import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type Db } from "@questline/db";
import { buildWalkthrough, importQuestBook, parseQuestBook } from "@questline/minecraft";
import { readQuestBookFiles } from "@questline/minecraft/read";
import { importWalkthrough, loadWalkthrough } from "@questline/minecraft/walkthrough-store";
import { walkthroughTick, WALKTHROUGH_JOB } from "./walkthrough";

const FIXTURE = fileURLToPath(
  new URL("../../../packages/adapters/minecraft/src/fixtures/questbook", import.meta.url),
);

// Needs a migrated Postgres: DATABASE_URL=... pnpm --filter @questline/runner test
describe.skipIf(!process.env.DATABASE_URL)("walkthrough notes in the runner", () => {
  let db: Db; // the app's connection, under row-level security when APP_DATABASE_URL is set
  let admin: Db; // owns the tables, as packDb does in the runner
  const tag = `wt-${Date.now()}`;
  const game = { key: `atmons-wt-${tag}`, name: "All the Mons (runner test)" };
  let accountId = "";
  let packId = "";

  beforeAll(async () => {
    db = createDb();
    admin = createDb(process.env.DATABASE_URL);
    accountId = (
      await admin.account.create({ data: { steamId: tag, displayName: "O", isOwner: true } })
    ).id;
    const book = parseQuestBook(readQuestBookFiles(FIXTURE));
    packId = (await importQuestBook(admin, book, "1.0.0", game)).packId;
    await importWalkthrough(admin, packId, buildWalkthrough(book, "1.0.0"));
  });

  afterAll(async () => {
    await admin.aiRun.deleteMany({ where: { accountId } });
    await admin.account.delete({ where: { id: accountId } });
    await admin.packWalkthrough.deleteMany({ where: { packId } });
    // Saved notes are copied into PackText for the translate job (5.15).
    await admin.packText.deleteMany({ where: { packId } });
    await admin.edge.deleteMany({ where: { from: { packId } } });
    await admin.node.deleteMany({ where: { packId } });
    await admin.knowledgePack.deleteMany({ where: { gameKey: game.key } });
    await admin.game.delete({ where: { key: game.key } });
    await Promise.all([db.$disconnect(), admin.$disconnect()]);
  });

  it("queues one batch at a time and keeps only the checked notes", async () => {
    const now = new Date();
    expect(await walkthroughTick(db, admin, accountId, false, now, undefined, game.key)).toBeNull();
    const id = await walkthroughTick(db, admin, accountId, true, now, undefined, game.key);
    expect(id).toBeTruthy();
    // One at a time: nothing more while it waits.
    expect(await walkthroughTick(db, admin, accountId, true, now, undefined, game.key)).toBeNull();

    const run = await admin.aiRun.findUniqueOrThrow({ where: { id: id! } });
    expect(run.job).toBe(WALKTHROUGH_JOB);
    const input = run.input as { chapterId: string; asked: string[]; steps: { step: string }[] };
    expect(input.steps.map((s) => s.step)).toEqual(input.asked);

    await admin.aiRun.update({
      where: { id: id! },
      data: {
        outcome: "OK",
        finishedAt: now,
        result: {
          steps: [
            {
              step: input.asked[0],
              details: [
                { kind: "tip", text: "Check the quest book after the first login." },
                { kind: "tip", text: "<script>nope</script>" },
              ],
            },
          ],
        },
      },
    });
    const log: string[] = [];
    // Applying the notes needs no AI, so it happens even with the job turned off.
    await walkthroughTick(db, admin, accountId, false, now, (m) => log.push(m), game.key);
    expect(log).toEqual(["walkthrough notes: 1 steps kept, 1 notes turned down"]);
    const w = (await loadWalkthrough(admin, packId))!;
    const step = w.chapters.find((c) => c.id === input.chapterId)!.steps[0]!;
    expect(step.details.at(-1)).toEqual({
      kind: "tip",
      text: "Check the quest book after the first login.",
      source: "ai",
    });
    // Applied once only.
    await walkthroughTick(db, admin, accountId, false, now, (m) => log.push(m), game.key);
    expect(log).toHaveLength(1);
  });
});
