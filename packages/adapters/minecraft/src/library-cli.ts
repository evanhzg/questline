// The library's classics and 3D models (5.11.2), into the current pack. From the repository root:
//   pnpm --filter @questline/minecraft library:import [--dry-run]
// Writes the classics (library/classics.ts) at the walkthrough step each fits, then a model for every
// build that has none from the owner (or from the AI, accepted by the owner, 5.12): a real build from an open-source project when one fits
// (library/found/, credited), else one Questline draws from the build's parts. An owner's upload or
// capture is never replaced. Run `blocks:import` first, so the models know which parts are blocks.
// Safe to run again: it rewrites the classics and the models it wrote before.
import { createDb } from "@questline/db";
import type { Build } from "./builds";
import { publishBuilds } from "./builds-store";
import { CLASSICS, classicModel, stepFor } from "./library/classics";
import { FOUND, foundModel, libraryModel } from "./library/found";
import { currentPack } from "./load";
import { mcPack, MC_PACK_KEYS } from "./packs";
import { KEPT_SOURCES, publishStructure, type StructureSource } from "./structures-store";
import type { WalkthroughChapter } from "./walkthrough";

function arg(name: string): string | undefined {
  const args = process.argv.slice(2);
  const at = args.indexOf(`--${name}`);
  if (at >= 0) return args[at + 1];
  return args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
}

const packKey = arg("pack") ?? "atmons";
const packDef = mcPack(packKey);
if (!packDef) {
  console.error(`Unknown --pack "${packKey}". Choose one of: ${MC_PACK_KEYS.join(", ")}`);
  process.exit(2);
}

const dry = process.argv.includes("--dry-run");
// The owner connection: the app role may only read game data.
const db = createDb(process.env.DATABASE_URL);
try {
  const pack = await currentPack(db, packKey);
  if (!pack)
    throw new Error(`no pack loaded for ${packKey}: run quests:import --pack ${packKey} first`);
  console.log(`Pack ${packKey}@${pack.version}${dry ? " (dry run: nothing is written)" : ""}`);

  // The classics, each at the step it fits.
  const chapters = (
    await db.packWalkthrough.findMany({
      where: { packId: pack.id },
      select: { chapter: true, position: true, content: true },
    })
  ).map((r) => {
    const c = r.content as unknown as WalkthroughChapter;
    return { id: r.chapter, position: r.position, title: c.title, steps: c.steps };
  });
  const titleOf = new Map(
    chapters.flatMap((c) => c.steps.map((s) => [s.id, `${c.title} › ${s.title}`])),
  );
  // Vanilla only keeps classics made solely of vanilla minecraft: items/blocks (no modded farms).
  const isVanillaOnly = (c: (typeof CLASSICS)[number]) =>
    [...c.machines, ...c.materials].every((m) => m.item.startsWith("minecraft:"));
  const pool = packDef.kind === "vanilla" ? CLASSICS.filter(isVanillaOnly) : CLASSICS;
  const drafts = pool.flatMap(({ match, model: _model, ...c }) => {
    const at = stepFor(match, chapters);
    if (!at) return [];
    console.log(`  ${c.key} at ${titleOf.get(at.step)}`);
    return [{ ...c, ...at }];
  });
  if (!dry) {
    const r = await publishBuilds(db, pack.id, drafts, null, new Date(), "questline");
    console.log(
      `Classics: ${r.written.length} written${r.skipped.length ? `, ${r.skipped.length} left out` : ""}.`,
    );
  }

  // A model for every build without the owner's.
  const [builds, have, blocks] = await Promise.all([
    db.packBuild.findMany({ where: { packId: pack.id }, select: { key: true, content: true } }),
    db.packStructure.findMany({ where: { packId: pack.id }, select: { key: true, source: true } }),
    db.packBlock.findMany({ where: { packId: pack.id }, select: { block: true } }),
  ]);
  if (!blocks.length)
    console.log("No block looks for this pack: run blocks:import first for the best models.");
  const known = new Set(blocks.map((b) => b.block));
  // The owner's uploads and captures, and the AI's models the owner accepted (5.12), stay.
  const owners = new Set(
    have.filter((h) => KEPT_SOURCES.includes(h.source as StructureSource)).map((h) => h.key),
  );
  const classic = new Map(CLASSICS.map((c) => [c.key, c]));
  const keys = new Set(builds.map((b) => b.key));
  if (dry) for (const d of drafts) keys.add(d.key);
  const counts = { found: 0, drawn: 0, auto: 0, owner: 0, none: 0 };
  for (const key of [...keys].sort()) {
    if (owners.has(key)) {
      counts.owner++;
      continue;
    }
    const c = classic.get(key);
    const b = builds.find((x) => x.key === key)?.content as unknown as Build | undefined;
    const model = c
      ? {
          structure: classicModel(c, foundModel),
          how: "found" in c.model ? ("found" as const) : ("drawn" as const),
        }
      : b
        ? libraryModel(key, [...b.machines, ...b.materials], (id) => known.has(id))
        : null;
    if (!model) {
      counts.none++;
      console.log(`  ${key}: no model (none of its parts is a block)`);
      continue;
    }
    counts[model.how]++;
    if (!dry)
      await publishStructure(
        db,
        pack.id,
        key,
        model.structure,
        model.how === "found" ? "library" : "generated",
      );
  }
  console.log(
    `Models: ${counts.found} real builds (of ${FOUND.length} files), ${counts.drawn} drawn, ` +
      `${counts.auto} from the parts in a row, ${counts.owner} kept from the owner, ${counts.none} without.`,
  );
} finally {
  await db.$disconnect();
}
