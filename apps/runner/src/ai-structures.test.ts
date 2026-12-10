import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type Db } from "@questline/db";
import { asStructureOps, type Build } from "@questline/minecraft";
import { loadStructure, publishStructure } from "@questline/minecraft/structures-store";
import { STRUCTURE_JOB, structureTick } from "./ai-structures";

// Needs a migrated Postgres: DATABASE_URL=... pnpm --filter @questline/runner test
describe.skipIf(!process.env.DATABASE_URL)("the AI's 3D models in the runner", () => {
  let db: Db; // the app's connection, under row-level security when APP_DATABASE_URL is set
  let admin: Db; // owns the shared tables, as packDb does in the runner
  const tag = `as-${Date.now()}`;
  const game = { key: `atmons-as-${tag}`, name: "All the Mons (AI structures test)" };
  let accountId = "";
  let packId = "";

  const build = (key: string, title: string): Build => ({
    key,
    title,
    kind: "processing",
    summary: "Smelts what goes in the chest.",
    chapter: "c",
    step: "s",
    machines: [{ item: "minecraft:furnace", name: "Furnace", count: 1 }],
    materials: [{ item: "minecraft:stone", name: "Stone", count: 9 }],
    steps: ["Lay the floor.", "Put the furnace on it."],
    cost: [],
    costGaps: { noRecipe: [], scripted: [] },
    source: "ai",
  });
  const drawing = (block = "minecraft:stone") => ({
    structure: {
      palette: [{ block }, { block: "minecraft:furnace", props: { facing: "south" } }],
      shapes: [
        { shape: "box", from: [0, 0, 0], to: [2, 0, 2], use: 0 },
        { shape: "block", from: [1, 1, 1], use: 1 },
      ],
      about: "A stone floor with the furnace in the middle, facing south.",
    },
  });

  beforeAll(async () => {
    db = createDb();
    admin = createDb(process.env.DATABASE_URL);
    accountId = (
      await admin.account.create({ data: { steamId: tag, displayName: "O", isOwner: true } })
    ).id;
    await admin.game.create({ data: { key: game.key, name: game.name } });
    packId = (
      await admin.knowledgePack.create({
        data: { gameKey: game.key, version: "1.0.0", content: {} },
      })
    ).id;
    for (const [key, title] of [
      ["test-smelter", "A smelter"],
      ["test-row", "Machines in a row"],
      // A key Questline draws a model of, and a real build: the first is asked last, the second never.
      ["mekanism-fission-reactor-failsafe", "A drawn reactor"],
      ["test-real", "A real build"],
    ] as const)
      await admin.packBuild.create({
        data: {
          packId,
          key,
          kind: "processing",
          chapter: "c",
          step: "s",
          content: JSON.parse(JSON.stringify(build(key, title))),
        },
      });
    const look = (when: Record<string, string>[]) => ({
      models: [{ faces: {} }],
      variants: when.map((w) => ({ when: w, m: 0 })),
    });
    await admin.packBlock.createMany({
      data: [
        { packId, block: "minecraft:stone", look: look([{}]) },
        { packId, block: "minecraft:command_block", look: look([{}]) },
        {
          packId,
          block: "minecraft:furnace",
          look: look(["north", "south", "east", "west"].map((facing) => ({ facing }))),
        },
      ],
    });
    // The second build shows only its machines in a row.
    await publishStructure(
      admin,
      packId,
      "test-row",
      {
        format: 1,
        size: [1, 1, 1],
        palette: [{ block: "minecraft:furnace" }],
        blocks: [[0, 0, 0, 0]],
      },
      "generated",
    );
    for (const [key, source] of [
      ["mekanism-fission-reactor-failsafe", "generated"],
      ["test-real", "library"],
    ] as const)
      await publishStructure(
        admin,
        packId,
        key,
        {
          format: 1,
          size: [1, 1, 1],
          palette: [{ block: "minecraft:stone" }],
          blocks: [[0, 0, 0, 0]],
        },
        source,
      );
  });

  afterAll(async () => {
    await admin.proposal.deleteMany({ where: { accountId } });
    await admin.aiRun.deleteMany({ where: { accountId } });
    await admin.account.delete({ where: { id: accountId } });
    await admin.packStructure.deleteMany({ where: { packId } });
    await admin.packBlock.deleteMany({ where: { packId } });
    await admin.packBuild.deleteMany({ where: { packId } });
    await admin.knowledgePack.deleteMany({ where: { gameKey: game.key } });
    await admin.game.delete({ where: { key: game.key } });
    await Promise.all([db.$disconnect(), admin.$disconnect()]);
  });

  const finish = (id: string, result: unknown) =>
    admin.aiRun.update({
      where: { id },
      data: { outcome: "OK", finishedAt: new Date(), result: JSON.parse(JSON.stringify(result)) },
    });

  it("draws a build without a model, retries a drawing turned down, then waits for the owner", async () => {
    const now = new Date();
    const tick = (on: boolean, log?: (m: string) => void) =>
      structureTick(db, admin, accountId, on, now, log, game.key);
    expect(await tick(false)).toBeNull();
    const first = await tick(true);
    expect(first).toBeTruthy();
    // One at a time.
    expect(await tick(true)).toBeNull();
    const run = await admin.aiRun.findUniqueOrThrow({ where: { id: first! } });
    expect(run.job).toBe(STRUCTURE_JOB);
    expect(run.input).toMatchObject({
      key: "test-smelter",
      replaces: "none",
      build: { machines: [{ item: "minecraft:furnace", block: true }] },
    });

    // A command block is not on the list: turned down, and asked again with the reason.
    await finish(first!, drawing("minecraft:command_block"));
    const log: string[] = [];
    const again = await tick(true, (m) => log.push(m));
    expect(log.at(-1)).toBe("3D models: 0 waiting for review, 1 turned down");
    const retry = await admin.aiRun.findUniqueOrThrow({ where: { id: again! } });
    expect(retry.input).toMatchObject({
      key: "test-smelter",
      lastTry: "palette 0: minecraft:command_block is not a block players build with",
    });

    await finish(again!, drawing());
    await tick(false, (m) => log.push(m));
    expect(log.at(-1)).toBe("3D models: 1 waiting for review, 0 turned down");
    const proposal = await admin.proposal.findFirstOrThrow({
      where: { accountId, aiRunId: again! },
    });
    expect(proposal.status).toBe("PENDING");
    const ops = asStructureOps(proposal.ops)!;
    expect(ops).toMatchObject({ key: "test-smelter", title: "A smelter", replaces: "none" });
    expect(ops.structure.blocks).toHaveLength(10);
    // Nothing shown before the owner answers.
    expect(await loadStructure(admin, packId, "test-smelter")).toBeNull();

    // The owner accepts: published as the AI's, once.
    await admin.proposal.update({
      where: { id: proposal.id },
      data: {
        status: "APPLIED",
        decidedAt: now,
        ops: JSON.parse(JSON.stringify({ ...ops, decision: { accepted: true } })),
      },
    });
    const next = await tick(true, (m) => log.push(m));
    expect(log.at(-1)).toBe("3D models: 1 of the AI's published");
    const stored = await loadStructure(admin, packId, "test-smelter");
    expect(stored?.source).toBe("ai");
    expect(stored?.structure.size).toEqual([3, 2, 3]);

    // Then the build with its machines in a row; the AI may say it does not know.
    expect((await admin.aiRun.findUniqueOrThrow({ where: { id: next! } })).input).toMatchObject({
      key: "test-row",
      replaces: "row",
    });
    await finish(next!, { structure: null });
    const drawn = await tick(true, (m) => log.push(m));
    expect(log).toContain("structure for test-row: the AI does not know how it looks");
    expect((await loadStructure(admin, packId, "test-row"))?.source).toBe("generated");

    // Then a model Questline drew; never the real build.
    expect((await admin.aiRun.findUniqueOrThrow({ where: { id: drawn! } })).input).toMatchObject({
      key: "mekanism-fission-reactor-failsafe",
      replaces: "drawn",
    });
    await finish(drawn!, { structure: null });
    expect(await tick(true, (m) => log.push(m))).toBeNull();
    expect((await loadStructure(admin, packId, "test-real"))?.source).toBe("library");
  });
});
