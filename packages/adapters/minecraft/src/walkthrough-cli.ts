// Builds the default walkthrough from a pack's quest book, to read it through. From the repository root:
//   pnpm --filter @questline/minecraft quests:walkthrough --dir <pack or quests folder> [--md out.md] [--json out.json]
// Reads files only and writes nothing to the database: `quests:import` stores the walkthrough with the pack.
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseQuestBook } from "./book";
import { packVersionNear, questsDir, readQuestBookFiles } from "./read";
import { buildWalkthrough, duration, walkthroughMarkdown } from "./walkthrough";

function arg(name: string): string | undefined {
  const args = process.argv.slice(2);
  const at = args.indexOf(`--${name}`);
  if (at >= 0) return args[at + 1];
  return args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
}

// pnpm runs this in the package's folder; a relative path is the caller's.
const here = (p: string) => resolve(process.env.INIT_CWD ?? process.cwd(), p);
const dirArg = arg("dir");
if (!dirArg) {
  console.error("Give the pack's folder: --dir <path>");
  process.exit(2);
}
const dir = here(dirArg);
const root = questsDir(dir);
const version = arg("pack-version") ?? packVersionNear(dir) ?? packVersionNear(root);
const w = buildWalkthrough(parseQuestBook(readQuestBookFiles(root)), version);

const kinds: Record<string, number> = {};
for (const s of w.chapters.flatMap((c) => [...c.details, ...c.steps.flatMap((x) => x.details)]))
  kinds[`${s.kind} (${s.source})`] = (kinds[`${s.kind} (${s.source})`] ?? 0) + 1;
console.log(
  `${w.counts.chapters} chapters, ${w.counts.steps} steps, ${w.counts.quests} quests, ` +
    `about ${duration(w.chapters.reduce((m, c) => m + c.minutes, 0))} by the guide.`,
);
console.log(
  `Details: ${Object.entries(kinds)
    .sort((a, b) => b[1] - a[1])
    .map(([k, n]) => `${k} ${n}`)
    .join(", ")}`,
);
const moved = w.chapters.filter((c, i) =>
  c.needs.some((n) => w.chapters.findIndex((x) => x.id === n) > i),
);
if (moved.length)
  console.log(
    `Chapters that wait on a later one (loops in the book): ${moved.map((c) => c.title).join(", ")}`,
  );
for (const s of w.sources.filter((x) => !x.used)) console.log(`Source ${s.id}: ${s.note}`);

const md = arg("md");
if (md) {
  writeFileSync(here(md), walkthroughMarkdown(w).join("\n"));
  console.log(`Wrote ${here(md)}`);
}
const out = arg("json");
if (out) {
  writeFileSync(here(out), JSON.stringify(w, null, 2));
  console.log(`Wrote ${here(out)}`);
}
