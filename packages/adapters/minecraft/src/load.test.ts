import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type Db } from "@questline/db";
import { parseQuestBook, type QuestBookFiles } from "./book";
import { ref } from "./graph";
import { currentPack, importQuestBook } from "./load";
import { readQuestBookFiles } from "./read";

const ready = !!process.env.DATABASE_URL;
const files = readQuestBookFiles(fileURLToPath(new URL("./fixtures/questbook", import.meta.url)));

/** The next pack version: the kill quest is gone, the glowstone quest asks for more, one is new. */
function nextVersion(f: QuestBookFiles): QuestBookFiles {
  return {
    ...f,
    chapters: f.chapters.map((c) => {
      if (c.file !== "aether") return c;
      const text = c.text
        .replace(
          /\t\t\{\n\t\t\tdependencies: \["5825892699A8DCB7"\]\n\t\t\thide_until_deps_visible[\s\S]*?\n\t\t\}\n/,
          "",
        )
        .replace("count: 10", "count: 16")
        .replace('"127807B986E056C0"', '"3677156DC4D715D0"')
        .replace(
          "\tquests: [\n",
          '\tquests: [\n\t\t{\n\t\t\tid: "0AAAAAAAAAAAAAA1"\n\t\t\ttasks: [{ id: "0AAAAAAAAAAAAAA2", type: "checkmark" }]\n\t\t\tx: 9.0d\n\t\t\ty: 9.0d\n\t\t}\n',
        );
      return { ...c, text };
    }),
  };
}

describe.skipIf(!ready)("importing a quest book", () => {
  const db = ready ? createDb(process.env.DATABASE_URL) : (null as never);
  const tag = `mc-${Date.now()}`;
  // A game of its own, so other test files importing the fixture do not become "the previous version".
  const game = { key: `atmons-test-${tag}`, name: "All the Mons (test)" };
  let a: string;
  let b: string;
  const node = (packId: string, quest: string) =>
    db.node.findUniqueOrThrow({
      where: { packId_packRef: { packId, packRef: ref.quest(quest, game.key) } },
      select: { id: true },
    });

  beforeAll(async () => {
    a = (await db.account.create({ data: { steamId: `${tag}-a`, displayName: "A" } })).id;
    b = (await db.account.create({ data: { steamId: `${tag}-b`, displayName: "B" } })).id;
  });

  afterAll(async () => {
    if (!db) return;
    for (const id of [a, b]) {
      await db.comment.deleteMany({ where: { accountId: id } });
      await db.task.deleteMany({ where: { accountId: id } });
      await db.progress.deleteMany({ where: { accountId: id } });
      await db.account.delete({ where: { id } });
    }
    await db.edge.deleteMany({ where: { from: { pack: { gameKey: game.key } } } });
    await db.node.deleteMany({ where: { pack: { gameKey: game.key } } });
    await db.knowledgePack.deleteMany({ where: { gameKey: game.key } });
    await db.game.delete({ where: { key: game.key } });
    await db.$disconnect();
  });

  let v1: string;

  it("writes every quest and edge, and a second run writes nothing", async () => {
    const book = parseQuestBook(files);
    const first = await importQuestBook(db, book, "1.0.0", game);
    expect(first).toMatchObject({ created: true, nodes: 12, edges: 13, written: 12, stale: 0 });
    expect(first.carried).toBeUndefined();
    const again = await importQuestBook(db, book, "1.0.0", game);
    expect(again).toMatchObject({ created: false, packId: first.packId, written: 0, stale: 0 });
    expect(await db.edge.count({ where: { from: { packId: first.packId } } })).toBe(13);
    const pack = await currentPack(db, game.key);
    expect(pack).toMatchObject({ id: first.packId, version: "1.0.0" });
    expect((pack!.content as { id: string }).id).toBe(`${game.key}-quests@1.0.0`);
    v1 = first.packId;
  }, 60_000);

  it("refuses a version that is not one", async () => {
    await expect(importQuestBook(db, parseQuestBook(files), "../x", game)).rejects.toThrow(
      /not a pack version/,
    );
  });

  it("carries progress to a newer version by quest id, and flags tasks whose quest is gone", async () => {
    const kill = await node(v1, "127807B986E056C0");
    const glow = await node(v1, "3677156DC4D715D0");
    const root = await node(v1, "270BEFADE842144B");
    await db.progress.createMany({
      data: [
        { accountId: a, nodeId: root.id, state: "done", source: "manual" },
        { accountId: a, nodeId: kill.id, state: "done", source: "manual" },
        { accountId: b, nodeId: glow.id, state: "open", counter: 4, source: "manual" },
      ],
    });
    const kept = await db.task.create({
      data: { accountId: a, title: "Glowstone", nodeId: glow.id },
    });
    const gone = await db.task.create({
      data: { accountId: a, title: "Sheepuff", nodeId: kill.id },
    });

    const r = await importQuestBook(db, parseQuestBook(nextVersion(files)), "1.1.0", game);
    expect(r).toMatchObject({ created: true, nodes: 12, stale: 0 });
    expect(r.diff).toEqual({
      from: "1.0.0",
      added: 1,
      removed: ["127807B986E056C0"],
      changed: ["290BC3C90F2A2C40", "3677156DC4D715D0"],
      kept: 11,
    });
    expect(r.carried).toEqual({ progress: 2, orphanedProgress: 1, tasksMoved: 1, tasksFlagged: 1 });

    const rows = await db.progress.findMany({
      where: { node: { packId: r.packId } },
      select: { accountId: true, state: true, counter: true, node: { select: { packRef: true } } },
    });
    expect(rows.map((p) => [p.accountId, p.node.packRef, p.state, p.counter]).sort()).toEqual(
      [
        [a, ref.quest("270BEFADE842144B", game.key), "done", 0],
        [b, ref.quest("3677156DC4D715D0", game.key), "open", 4],
      ].sort(),
    );
    // The old version keeps what it had.
    expect(await db.progress.count({ where: { node: { packId: v1 } } })).toBe(3);

    expect((await db.task.findUniqueOrThrow({ where: { id: kept.id } })).nodeId).toBe(
      (await node(r.packId, "3677156DC4D715D0")).id,
    );
    expect((await db.task.findUniqueOrThrow({ where: { id: gone.id } })).nodeId).toBe(kill.id);
    const flags = await db.comment.findMany({ where: { taskId: gone.id } });
    expect(flags).toHaveLength(1);
    expect(flags[0]).toMatchObject({ author: "SYSTEM", accountId: a });
    expect(flags[0]!.body).toContain("127807B986E056C0");

    expect((await currentPack(db, game.key))!.version).toBe("1.1.0");
    const content = (await currentPack(db, game.key))!.content as { diff: { from: string } };
    expect(content.diff.from).toBe("1.0.0");

    // Loading 1.1.0 again moves nothing a second time.
    const again = await importQuestBook(db, parseQuestBook(nextVersion(files)), "1.1.0", game);
    expect(again).toMatchObject({ created: false, written: 0 });
    expect(again.carried).toBeUndefined();
    expect(await db.comment.count({ where: { taskId: gone.id } })).toBe(1);
  }, 60_000);
});
