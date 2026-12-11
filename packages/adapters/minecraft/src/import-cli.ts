// Imports a pack's quest book. From the repository root:
//   pnpm --filter @questline/minecraft quests:import [--pack atmons|vanilla|atm10tts|homestead|allofcreate]
//     [--dir <pack or quests folder>] [--pack-version 1.2.3] [--dry-run] [--no-items]
//     [--assets <client jar or resource pack>]... [--no-blocks]
// `--pack` defaults to `atmons` (5.17). For `vanilla`, the built-in 1.21.1 advancements book is used
// without needing `--dir`. For FTB Quests packs, `--dir` is the pack's (or server's) folder, or its
// config/ftbquests/quests folder. The version is read from config/bcc-common.toml when the pack has
// one; --pack-version sets it otherwise. --dry-run reads and reports without touching the database.
import { describeReport, parseQuestBook } from "./book";
import { checkVersion, importQuestBook } from "./load";
import { mcPack, MC_PACK_KEYS } from "./packs";
import { resolve } from "node:path";
import { packVersionNear, questsDir, readLangFiles, readQuestBookFiles } from "./read";
import { bookFallbackTexts, importTexts, readTexts } from "./texts";
import { VANILLA_VERSION, vanillaBook, vanillaTexts } from "./vanilla";
import { buildWalkthrough } from "./walkthrough";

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

const dirArg = arg("dir");
if (!dirArg && packDef.kind !== "vanilla") {
  console.error("Give the pack's folder: --dir <path>");
  process.exit(2);
}
// pnpm runs this in the package's folder; a relative path is the caller's.
const dir = dirArg ? resolve(process.env.INIT_CWD ?? process.cwd(), dirArg) : undefined;
const root = dir && packDef.kind !== "vanilla" ? questsDir(dir) : undefined;
const given = arg("pack-version");
const found =
  given || packDef.kind === "vanilla"
    ? undefined
    : ((dir ? packVersionNear(dir) : undefined) ?? (root ? packVersionNear(root) : undefined));
if (!given && !found && packDef.kind !== "vanilla") {
  console.error(
    "The pack's version is not in config/bcc-common.toml: give it with --pack-version.",
  );
  process.exit(2);
}
const version = checkVersion(given ?? found ?? VANILLA_VERSION);
const book = packDef.kind === "vanilla" ? vanillaBook() : parseQuestBook(readQuestBookFiles(root!));
console.log(`${packDef.packName}@${version}${found ? " (version from bcc-common.toml)" : ""}`);
for (const line of describeReport(book.report)) console.log(`  ${line}`);

if (process.argv.includes("--dry-run")) process.exit(0);

const { createDb } = await import("@questline/db");
const { importWalkthrough } = await import("./walkthrough-store");
// The owner connection: the app role may only read game data, and progress moves across accounts.
const db = createDb(process.env.DATABASE_URL);
try {
  const r = await importQuestBook(db, book, version, {
    key: packDef.key,
    name: packDef.name,
    packName: packDef.packName,
  });
  console.log(
    `${r.created ? "Loaded" : "Updated"}: ${r.nodes} quests, ${r.edges} edges, ${r.written} written.` +
      (r.stale ? ` ${r.stale} older quests kept for existing progress.` : ""),
  );
  // The quest text in English (lang file plus any inline text from chapter files), and the pack's
  // own French where it has some (5.5, 5.13, 5.17).
  const { en: enTexts, fr: frTexts } =
    packDef.kind === "vanilla"
      ? vanillaTexts()
      : (() => {
          const en = readTexts(readLangFiles(root!, "en_us"));
          for (const [k, v] of bookFallbackTexts(book, new Set(en.keys()))) en.set(k, v);
          return { en, fr: readTexts(readLangFiles(root!, "fr_fr")) };
        })();
  const texts = await importTexts(db, r.packId, enTexts, { fr: frTexts });
  console.log(
    `Texts: ${texts.entries} in English, ${texts.fromPack.fr ?? 0} in French from the pack, ` +
      `${texts.carried} translations carried over.`,
  );
  // The default walkthrough, built from the book by rules (5.6); the AI's notes on unchanged steps stay.
  const wt = await importWalkthrough(db, r.packId, buildWalkthrough(book, version));
  console.log(
    `Walkthrough: ${wt.chapters} chapters, ${wt.steps} steps, ${wt.notesKept} AI notes kept` +
      (wt.removed ? `, ${wt.removed} old chapters removed.` : "."),
  );
  // The pack's items and recipes, from its mods and KubeJS data (5.8), when the mods are there.
  const { hasMods, readPackItems } = await import("./items");
  const { carryBuilds, importItems } = await import("./builds-store");
  if (process.argv.includes("--no-items")) {
    console.log("Items: not read (--no-items).");
  } else if (dir && hasMods(dir)) {
    const ix = readPackItems(dir);
    const n = await importItems(db, r.packId, ix);
    const c = ix.counts;
    console.log(
      `Items: ${n} from ${c.jars} mods (${c.named} named, ${c.recipes} with a recipe, ` +
        `${c.scripted} named by the pack's scripts)` +
        (c.unread ? `; ${c.unread} jars could not be read.` : "."),
    );
  } else {
    console.log(
      "Items: no mods/ folder beside the quest book, so the builds library checks items against the quest book only.",
    );
  }
  // How the pack's blocks look, for the builds in 3D (5.11), from the same jars and any --assets.
  const { assetSources, readBlockLooks } = await import("./block-files");
  const { carryStructures, importBlocks } = await import("./structures-store");
  const assets = process.argv
    .flatMap((a, i, all) =>
      a === "--assets" ? [all[i + 1] ?? ""] : a.startsWith("--assets=") ? [a.slice(9)] : [],
    )
    .filter(Boolean)
    .map((a) => resolve(a));
  if (process.argv.includes("--no-blocks")) {
    console.log("Blocks: not read (--no-blocks).");
  } else if ((dir && hasMods(dir)) || assets.length) {
    const bx = readBlockLooks(assetSources(dir ?? ".", assets));
    const n = await importBlocks(db, r.packId, bx);
    const vanilla = [...bx.textures.keys()].some((t) => t.startsWith("minecraft:"));
    console.log(
      `Blocks: ${n.blocks} looks and ${n.textures} textures from ${bx.read} sources` +
        (bx.unread ? ` (${bx.unread} could not be read)` : "") +
        (vanilla
          ? "."
          : "; no vanilla textures (give the game's client jar with --assets), so vanilla blocks show as plain colours."),
    );
  }
  // The builds library (5.8): builds accepted on the previous version stay while their step does.
  const builds = await carryBuilds(db, r.packId);
  const structures = await carryStructures(db, r.packId);
  if (structures) console.log(`Builds in 3D: ${structures} carried over.`);
  if (builds.carried || builds.dropped.length)
    console.log(
      `Builds: ${builds.carried} carried over` +
        (builds.dropped.length
          ? `, ${builds.dropped.length} left behind (their step is gone).`
          : "."),
    );
  if (r.diff) {
    console.log(
      `Against ${r.diff.from}: ${r.diff.added} added, ${r.diff.removed.length} removed, ` +
        `${r.diff.changed.length} changed, ${r.diff.kept} kept.`,
    );
  }
  if (r.carried) {
    const c = r.carried;
    console.log(
      `Progress carried: ${c.progress} rows, ${c.orphanedProgress} left on removed quests; ` +
        `${c.tasksMoved} tasks moved, ${c.tasksFlagged} flagged.`,
    );
  }
} finally {
  await db.$disconnect();
}
