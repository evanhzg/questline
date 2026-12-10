import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type Db } from "@questline/db";
import {
  asBuildsOps,
  buildWalkthrough,
  importQuestBook,
  parseQuestBook,
} from "@questline/minecraft";
import { readQuestBookFiles } from "@questline/minecraft/read";
import { carryBuilds, importItems, loadBuilds } from "@questline/minecraft/builds-store";
import { ItemIndexBuilder } from "@questline/minecraft/items";
import { importWalkthrough } from "@questline/minecraft/walkthrough-store";
import { buildsTick, BUILDS_JOB } from "./builds";

const FIXTURE = fileURLToPath(
  new URL("../../../packages/adapters/minecraft/src/fixtures/questbook", import.meta.url),
);

// Needs a migrated Postgres: DATABASE_URL=... pnpm --filter @questline/runner test
describe.skipIf(!process.env.DATABASE_URL)("builds library in the runner", () => {
  let db: Db; // the app's connection, under row-level security when APP_DATABASE_URL is set
  let admin: Db; // owns the tables, as packDb does in the runner
  const tag = `bl-${Date.now()}`;
  const game = { key: `atmons-bl-${tag}`, name: "All the Mons (builds test)" };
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
    const b = new ItemIndexBuilder();
    b.addItem("allthemons:pika_star");
    b.addItem("allthemons:star_frame");
    b.addNames(new Map([["allthemons:pika_star", "Pika Star"]]));
    b.addRecipe("data/allthemons/recipe/star_frame.json", {
      output: "allthemons:star_frame",
      recipe: {
        type: "minecraft:crafting_shaped",
        count: 1,
        ingredients: [{ tag: "c:ingots/iron", count: 8 }],
      },
    });
    await importItems(admin, packId, b.build());
  });

  afterAll(async () => {
    await admin.proposal.deleteMany({ where: { accountId } });
    await admin.aiRun.deleteMany({ where: { accountId } });
    await admin.account.delete({ where: { id: accountId } });
    await admin.packBuild.deleteMany({ where: { pack: { gameKey: game.key } } });
    await admin.packItem.deleteMany({ where: { pack: { gameKey: game.key } } });
    await admin.packWalkthrough.deleteMany({ where: { pack: { gameKey: game.key } } });
    await admin.edge.deleteMany({ where: { from: { pack: { gameKey: game.key } } } });
    await admin.node.deleteMany({ where: { pack: { gameKey: game.key } } });
    await admin.knowledgePack.deleteMany({ where: { gameKey: game.key } });
    await admin.game.delete({ where: { key: game.key } });
    await Promise.all([db.$disconnect(), admin.$disconnect()]);
  });

  it("drafts a chapter, waits for the owner, then adds what was accepted to the library", async () => {
    const now = new Date();
    expect(await buildsTick(db, admin, accountId, false, now, undefined, game.key)).toBeNull();
    const id = await buildsTick(db, admin, accountId, true, now, undefined, game.key);
    expect(id).toBeTruthy();
    // One at a time.
    expect(await buildsTick(db, admin, accountId, true, now, undefined, game.key)).toBeNull();

    const run = await admin.aiRun.findUniqueOrThrow({ where: { id: id! } });
    expect(run.job).toBe(BUILDS_JOB);
    const input = run.input as {
      chapterId: string;
      steps: { step: string }[];
      items: string[];
    };
    expect(input.items).toContain("allthemons:pika_star (Pika Star)");
    const step = input.steps[0]!.step;
    const draft = {
      key: "atm-star-altar",
      title: "Star altar",
      kind: "other",
      summary: "Where the Pika Star is put together at the end of the pack.",
      step,
      machines: [{ item: "allthemons:star_frame", count: 2 }],
      materials: [{ item: "allthemons:pika_star", count: 1 }],
      steps: ["Clear a flat area of five by five.", "Place the two frames facing each other."],
    };
    await admin.aiRun.update({
      where: { id: id! },
      data: {
        outcome: "OK",
        finishedAt: now,
        result: {
          builds: [
            draft,
            { ...draft, key: "made-up", machines: [{ item: "allthemons:not_real", count: 1 }] },
          ],
        },
      },
    });
    const log: string[] = [];
    // Proposing needs no AI, so it happens with the job turned off.
    await buildsTick(db, admin, accountId, false, now, (m) => log.push(m), game.key);
    expect(log).toEqual(["builds: 1 drafts waiting for review, 1 turned down"]);
    const proposal = await admin.proposal.findFirstOrThrow({ where: { accountId, aiRunId: id! } });
    const ops = asBuildsOps(proposal.ops)!;
    expect(ops.builds.map((b) => b.key)).toEqual(["atm-star-altar"]);
    expect(ops.rejected[0]).toContain("allthemons:not_real is not in the pack");
    // Nothing in the library before the owner answers.
    expect(await loadBuilds(admin, packId)).toEqual([]);

    await admin.proposal.update({
      where: { id: proposal.id },
      data: {
        status: "APPLIED",
        decidedAt: now,
        ops: { ...ops, decision: { accepted: ["atm-star-altar"] } },
      },
    });
    await buildsTick(db, admin, accountId, false, now, (m) => log.push(m), game.key);
    expect(log.at(-1)).toBe("builds: 1 added to the library");
    const [built] = await loadBuilds(admin, packId);
    expect(built).toMatchObject({
      key: "atm-star-altar",
      step,
      chapter: input.chapterId,
      cost: [{ tag: "c:ingots/iron", name: "Any iron ingots", count: 16 }],
    });
    expect(built!.machines[0]!.name).toBe("Star Frame");
    // Published once only.
    await buildsTick(db, admin, accountId, false, now, (m) => log.push(m), game.key);
    expect(log).toHaveLength(2);

    // The next chapter comes next; the key taken is shown to the AI as part of the library.
    const next = await buildsTick(db, admin, accountId, true, now, undefined, game.key);
    const nextInput = (await admin.aiRun.findUniqueOrThrow({ where: { id: next! } })).input as {
      chapterId: string;
      library: string[];
    };
    expect(nextInput.chapterId).not.toBe(input.chapterId);
    expect(nextInput.library).toEqual(["atm-star-altar: Star altar (other)"]);

    // A new pack version keeps the build while its step is there.
    const book = parseQuestBook(readQuestBookFiles(FIXTURE));
    const v2 = (await importQuestBook(admin, book, "1.0.1", game)).packId;
    await importWalkthrough(admin, v2, buildWalkthrough(book, "1.0.1"));
    expect(await carryBuilds(admin, v2)).toEqual({ carried: 1, dropped: [] });
    expect((await loadBuilds(admin, v2)).map((b) => b.key)).toEqual(["atm-star-altar"]);
  });

  it("lets the app role read the library but not write it", async () => {
    if (!process.env.APP_DATABASE_URL) return;
    expect((await loadBuilds(db, packId)).length).toBe(1);
    await expect(
      db.packBuild.create({
        data: { packId, key: "x", kind: "farm", chapter: "c", step: "s", content: {} },
      }),
    ).rejects.toThrow();
  });
});
