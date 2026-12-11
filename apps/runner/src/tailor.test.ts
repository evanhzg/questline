import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type Db } from "@questline/db";
import {
  asTailorOps,
  buildWalkthrough,
  importQuestBook,
  parseQuestBook,
  tailoredSteps,
  type PackContent,
} from "@questline/minecraft";
import { readQuestBookFiles } from "@questline/minecraft/read";
import { importWalkthrough } from "@questline/minecraft/walkthrough-store";
import { loadTailorState } from "@questline/minecraft/tailor-store";
import { tailorTick, TAILOR_JOB } from "./tailor";

const FIXTURE = fileURLToPath(
  new URL("../../../packages/adapters/minecraft/src/fixtures/questbook", import.meta.url),
);

// Needs a migrated Postgres: DATABASE_URL=... pnpm --filter @questline/runner test
describe.skipIf(!process.env.DATABASE_URL)("tailored walkthrough in the runner", () => {
  let db: Db; // the app's connection, under row-level security when APP_DATABASE_URL is set
  let admin: Db; // owns the tables, as packDb does in the runner
  const tag = `tl-${Date.now()}`;
  const game = { key: `atmons-tl-${tag}`, name: "All the Mons (tailor test)" };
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
    await admin.proposal.deleteMany({ where: { accountId } });
    await admin.aiRun.deleteMany({ where: { accountId } });
    await admin.minecraftSituation.deleteMany({ where: { accountId } });
    await admin.account.delete({ where: { id: accountId } });
    await admin.packWalkthrough.deleteMany({ where: { pack: { gameKey: game.key } } });
    await admin.edge.deleteMany({ where: { from: { pack: { gameKey: game.key } } } });
    await admin.node.deleteMany({ where: { pack: { gameKey: game.key } } });
    await admin.knowledgePack.deleteMany({ where: { gameKey: game.key } });
    await admin.game.delete({ where: { key: game.key } });
    await Promise.all([db.$disconnect(), admin.$disconnect()]);
  });

  it("asks when the game moved, applies what passes at once, and waits between runs", async () => {
    const now = new Date();
    const tick = (enabled: boolean, at = now, log?: (m: string) => void) =>
      tailorTick(db, admin, accountId, enabled, at, log, game.key);
    expect(await tick(false)).toBeNull();
    // Nothing known of the player yet: no progress, no linked player.
    expect(await tick(true)).toBeNull();

    await admin.minecraftSituation.create({
      data: {
        accountId,
        playerUuid: "00000000-0000-4000-8000-000000000001",
        playerName: "Steve",
        inventory: { "minecraft:dirt": 3 },
        dimension: "minecraft:overworld",
      },
    });
    // A test game is not a Minecraft pack: its area starts at L1, where tailoring does not run (7.1).
    expect(await tick(true)).toBeNull();
    await admin.account.update({
      where: { id: accountId },
      data: {
        autonomy: { areas: { [`game:${game.key}`]: { level: 2, since: now.toISOString() } } },
      },
    });
    const id = await tick(true);
    expect(id).toBeTruthy();
    // One at a time.
    expect(await tick(true)).toBeNull();

    const run = await admin.aiRun.findUniqueOrThrow({ where: { id: id! } });
    expect(run.job).toBe(TAILOR_JOB);
    const input = run.input as {
      window: string[];
      why: string;
      linked: { name: string };
      player: { name: string; dimension: string };
      steps: { step: string }[];
    };
    expect(input.why).toBe("first look");
    expect(input.linked.name).toBe("Steve");
    expect(input.player).toMatchObject({ name: "Steve", dimension: "minecraft:overworld" });
    expect(input.window.length).toBeGreaterThan(1);
    const [first, second] = input.window as [string, string];

    await admin.aiRun.update({
      where: { id: id! },
      data: {
        outcome: "OK",
        finishedAt: now,
        result: {
          changes: [
            {
              op: "note",
              step: first,
              kind: "tip",
              text: "You are in the right dimension already.",
            },
            { op: "skip", step: second, reason: "You already did this part on your own." },
            {
              op: "add",
              key: "made-up",
              after: first,
              title: "Something odd",
              do: ["Get the thing that is not real."],
              bring: [{ item: "allthemons:not_real", count: 1 }],
              reason: "Because it is needed soon.",
            },
          ],
        },
      },
    });
    const log: string[] = [];
    // Applying needs no AI, so it happens with the job turned off.
    await tick(false, now, (m) => log.push(m));
    expect(log).toEqual(["tailored walkthrough: 2 changes applied, 1 turned down"]);
    const proposal = await admin.proposal.findFirstOrThrow({ where: { accountId, aiRunId: id! } });
    expect(proposal).toMatchObject({ status: "APPLIED", autonomy: 2, area: `game:${game.key}` });
    const ops = asTailorOps(proposal.ops)!;
    expect(ops.player?.name).toBe("Steve");
    expect(ops.changes.map((c) => c.op)).toEqual(["note", "skip"]);
    expect(ops.rejected[0]).toContain("allthemons:not_real is not an item of the pack");
    // Applied once only.
    await tick(false, now, (m) => log.push(m));
    expect(log).toHaveLength(1);

    // The account now reads its walkthrough with the changes in force.
    const pack = await admin.knowledgePack.findUniqueOrThrow({ where: { id: packId } });
    const state = (await loadTailorState(
      db,
      accountId,
      { id: packId, content: pack.content as unknown as PackContent },
      { shared: admin },
    ))!;
    expect(state.tailored.skipped.map((s) => s.step.id)).toEqual([second]);
    const firstStep = tailoredSteps(state.tailored).find((s) => s.id === first)!;
    expect(firstStep.tailor.notes.map((n) => n.text)).toEqual([
      "You are in the right dimension already.",
    ]);

    // Not again within 2 hours; after that, only when the game moved (its own changes do not count).
    expect(await tick(true, new Date(now.getTime() + 60 * 60_000))).toBeNull();
    const later = new Date(now.getTime() + 3 * 3_600_000);
    expect(await tick(true, later)).toBeNull();
    await admin.minecraftSituation.updateMany({
      where: { accountId },
      data: { dimension: "minecraft:the_nether" },
    });
    const again = await tick(true, later);
    expect(again).toBeTruthy();
    const next = await admin.aiRun.findUniqueOrThrow({ where: { id: again! } });
    expect((next.input as { why: string; yourChanges: string[] }).why).toBe("a new dimension");
    expect((next.input as { yourChanges: string[] }).yourChanges).toHaveLength(2);
  });
});
