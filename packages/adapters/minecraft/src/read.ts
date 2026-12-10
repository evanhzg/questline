// Reads a quest book from disk: the pack's config/ftbquests/quests folder, given itself or through the
// instance (or server) folder above it. Files only; nothing of the running game is read.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import type { QuestBookFiles } from "./book";

const QUESTS = join("config", "ftbquests", "quests");

/** The quests folder: `dir` itself when it holds chapters/, else the pack's config/ftbquests/quests. */
export function questsDir(dir: string): string {
  if (existsSync(join(dir, "chapters"))) return dir;
  if (existsSync(join(dir, QUESTS, "chapters"))) return join(dir, QUESTS);
  throw new Error(`No FTB Quests book in ${dir}: expected chapters/ or ${QUESTS}/chapters/.`);
}

function snbtFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...snbtFiles(path));
    else if (name.endsWith(".snbt")) out.push(path);
  }
  return out;
}

/**
 * The files parseQuestBook takes. English names come from lang/en_us.snbt, or from the files of
 * lang/en_us/ when the pack splits them (files FTB Quests has already merged end in .snbt_merged and
 * are left out, as the game leaves them out).
 */
export function readQuestBookFiles(dir: string): QuestBookFiles {
  const root = questsDir(dir);
  const chapters = snbtFiles(join(root, "chapters")).map((path) => ({
    file: path
      .slice(join(root, "chapters").length + 1)
      .replace(/\\/g, "/")
      .replace(/\.snbt$/, ""),
    text: readFileSync(path, "utf8"),
  }));
  const groupsPath = join(root, "chapter_groups.snbt");
  return {
    chapters,
    ...(existsSync(groupsPath) ? { chapterGroups: readFileSync(groupsPath, "utf8") } : {}),
    lang: readLangFiles(root, "en_us"),
  };
}

/**
 * One language's files of the pack: lang/<code>.snbt, or the files of lang/<code>/ when the pack splits
 * them. Empty when the pack has none.
 */
export function readLangFiles(root: string, code: string): string[] {
  const file = join(root, "lang", `${code}.snbt`);
  const dir = join(root, "lang", code);
  return existsSync(file)
    ? [readFileSync(file, "utf8")]
    : existsSync(dir)
      ? snbtFiles(dir).map((p) => readFileSync(p, "utf8"))
      : [];
}

/**
 * The pack's version, when the pack says it: All the Mons, like most packs, sets `modpackVersion` in
 * config/bcc-common.toml (Better Compatibility Checker). Looked for above the quests folder.
 */
export function packVersionNear(dir: string): string | undefined {
  const candidates = [
    join(dir, "config", "bcc-common.toml"),
    join(dir, "..", "..", "bcc-common.toml"),
    join(dir, "..", "..", "..", "config", "bcc-common.toml"),
  ];
  for (const path of candidates) {
    if (!existsSync(path)) continue;
    const m = /^\s*modpackVersion\s*=\s*"([^"]+)"/m.exec(readFileSync(path, "utf8"));
    if (m) return m[1]!.trim();
  }
  return undefined;
}
