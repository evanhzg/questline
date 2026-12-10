// Imports a pack's quest book. From the repository root:
//   pnpm --filter @questline/minecraft quests:import --dir <pack or quests folder> [--pack-version 1.2.3] [--dry-run]
// --dir is the pack's (or server's) folder, or its config/ftbquests/quests folder. The version is read
// from config/bcc-common.toml when the pack has one; --pack-version sets it otherwise. --dry-run reads
// and reports without touching the database. Reads files only.
import { describeReport, parseQuestBook } from "./book";
import { PACK_NAME } from "./graph";
import { checkVersion, importQuestBook } from "./load";
import { resolve } from "node:path";
import { packVersionNear, questsDir, readLangFiles, readQuestBookFiles } from "./read";
import { importTexts, readTexts } from "./texts";
import { buildWalkthrough } from "./walkthrough";

function arg(name: string): string | undefined {
  const args = process.argv.slice(2);
  const at = args.indexOf(`--${name}`);
  if (at >= 0) return args[at + 1];
  return args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
}

const dirArg = arg("dir");
if (!dirArg) {
  console.error("Give the pack's folder: --dir <path>");
  process.exit(2);
}
// pnpm runs this in the package's folder; a relative path is the caller's.
const dir = resolve(process.env.INIT_CWD ?? process.cwd(), dirArg);
const root = questsDir(dir);
const given = arg("pack-version");
const found = given ? undefined : (packVersionNear(dir) ?? packVersionNear(root));
if (!given && !found) {
  console.error(
    "The pack's version is not in config/bcc-common.toml: give it with --pack-version.",
  );
  process.exit(2);
}
const version = checkVersion((given ?? found)!);
const book = parseQuestBook(readQuestBookFiles(root));
console.log(`${PACK_NAME}@${version}${found ? " (version from bcc-common.toml)" : ""}`);
for (const line of describeReport(book.report)) console.log(`  ${line}`);

if (process.argv.includes("--dry-run")) process.exit(0);

const { createDb } = await import("@questline/db");
const { importWalkthrough } = await import("./walkthrough-store");
// The owner connection: the app role may only read game data, and progress moves across accounts.
const db = createDb(process.env.DATABASE_URL);
try {
  const r = await importQuestBook(db, book, version);
  console.log(
    `${r.created ? "Loaded" : "Updated"}: ${r.nodes} quests, ${r.edges} edges, ${r.written} written.` +
      (r.stale ? ` ${r.stale} older quests kept for existing progress.` : ""),
  );
  // The quest text in English, and the pack's own French where it has some (5.5).
  const texts = await importTexts(db, r.packId, readTexts(readLangFiles(root, "en_us")), {
    fr: readTexts(readLangFiles(root, "fr_fr")),
  });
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
