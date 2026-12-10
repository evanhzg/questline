// The quest book's text in other languages (5.5). English is the source; another language comes from the
// pack's own language file where the pack has one, and from the AI for the rest. Everything an AI writes
// goes through `checkTranslation` first: the game's formatting must come out exactly as it went in.
import type { Db } from "@questline/db";
import { readLang, type QuestBook } from "./book";
import type { Snbt } from "./snbt";

/** The entries of the language file that are text for the player: quests, tasks, chapters and groups. */
export const TEXT_KEY =
  /^(?:quest\.[0-9A-F]{16}\.(?:title|quest_subtitle|quest_desc)|task\.[0-9A-F]{16}\.title|chapter\.[0-9A-F]{16}\.(?:title|chapter_subtitle)|chapter_group\.[0-9A-F]{16}\.title)$/;

/** Prefix for walkthrough-only texts (AI notes) in PackText, kept separate from quest-book keys. */
export const WALKTHROUGH_TEXT_PREFIX = "walkthrough.";

/** Languages Questline shows the quest book in. English is the source and the default. */
export const TEXT_LANGS = ["en", "fr"] as const;
export type TextLang = (typeof TEXT_LANGS)[number];

/** The pack's language files as text-for-the-player: a description's lines are joined by a newline. */
export function readTexts(files: string[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const [key, v] of readLang(files) as Map<string, Snbt>) {
    if (!TEXT_KEY.test(key)) continue;
    const text = Array.isArray(v)
      ? v.filter((x): x is string => typeof x === "string").join("\n")
      : typeof v === "string"
        ? v
        : "";
    if (text.trim()) out.set(key, text);
  }
  return out;
}

/**
 * Inline English text written directly in chapter SNBT files (not in `lang/en_us.snbt`), so the
 * translate job picks it up too. Existing keys from the language file always win.
 */
export function bookFallbackTexts(
  book: Pick<QuestBook, "groups" | "chapters" | "quests">,
  existing: ReadonlySet<string>,
): Map<string, string> {
  const out = new Map<string, string>();
  const add = (key: string, text: string | undefined) => {
    const t = text?.trim();
    if (t && !existing.has(key) && !out.has(key)) out.set(key, t);
  };
  for (const g of book.groups) add(`chapter_group.${g.id}.title`, g.title);
  for (const c of book.chapters) {
    add(`chapter.${c.id}.title`, c.title);
    add(`chapter.${c.id}.chapter_subtitle`, c.subtitle);
  }
  for (const q of book.quests) {
    if (q.titled) add(`quest.${q.id}.title`, q.title);
    add(`quest.${q.id}.quest_subtitle`, q.subtitle);
    if (q.description.length) add(`quest.${q.id}.quest_desc`, q.description.join("\n"));
  }
  return out;
}

/** Colour and format codes, placeholders and escaped line breaks: what a translation must keep as is. */
const TOKENS = /&[0-9a-fk-orA-FK-OR]|§.|\{[^{}\n]*\}|%\d*\$?[sd]|\\n|\\"/g;
const tokens = (s: string) => (s.match(TOKENS) ?? []).sort();

/**
 * Whether a translation can be shown in place of its source: not empty, the same number of lines, the
 * same formatting tokens (colour codes, `{...}` references, `%s`, `\n`), and not wildly longer.
 */
export function checkTranslation(source: string, text: string): boolean {
  const t = text.trim();
  if (!t || t.length > source.length * 4 + 60) return false;
  if (t.split("\n").length !== source.trim().split("\n").length) return false;
  const a = tokens(source);
  const b = tokens(t);
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

export type TextEntry = { key: string; text: string };

/** Entries grouped so a batch stays under a size: titles are short, descriptions are not. */
export function batchEntries(entries: TextEntry[], maxChars = 5000, maxItems = 30): TextEntry[][] {
  const out: TextEntry[][] = [];
  let cur: TextEntry[] = [];
  let size = 0;
  for (const e of entries) {
    if (cur.length && (cur.length >= maxItems || size + e.text.length > maxChars)) {
      out.push(cur);
      cur = [];
      size = 0;
    }
    cur.push(e);
    size += e.text.length;
  }
  if (cur.length) out.push(cur);
  return out;
}

const CHUNK = 2000;
const chunks = <T>(xs: T[]) =>
  Array.from({ length: Math.ceil(xs.length / CHUNK) }, (_, i) =>
    xs.slice(i * CHUNK, (i + 1) * CHUNK),
  );

/** Entries the AI gives up on after this many tries. */
export const MAX_TRIES = 3;

export type TextImport = { entries: number; fromPack: Record<string, number>; carried: number };

/**
 * Loads a pack's texts. `en` is the source; `other` holds a language from the pack's own files. English
 * that changed or went away drops its translations; the AI's translations of unchanged English carry
 * over from the pack's previous version. Safe to run again.
 */
export async function importTexts(
  db: Db,
  packId: string,
  en: Map<string, string>,
  other: Partial<Record<TextLang, Map<string, string>>> = {},
): Promise<TextImport> {
  const result: TextImport = { entries: en.size, fromPack: {}, carried: 0 };
  await db.$transaction(
    async (tx) => {
      const have = await tx.packText.findMany({
        where: { packId, lang: "en", NOT: { key: { startsWith: WALKTHROUGH_TEXT_PREFIX } } },
        select: { key: true, text: true },
      });
      const stale = have.filter((r) => en.get(r.key) !== r.text).map((r) => r.key);
      for (const part of chunks(stale))
        await tx.packText.deleteMany({ where: { packId, key: { in: part } } });
      const fresh = [...en]
        .filter(([key]) => !key.startsWith(WALKTHROUGH_TEXT_PREFIX))
        .map(([key, text]) => ({
          packId,
          lang: "en",
          key,
          text,
          source: "pack",
        }));
      for (const part of chunks(fresh))
        await tx.packText.createMany({ data: part, skipDuplicates: true });

      for (const [lang, texts] of Object.entries(other)) {
        if (!texts || lang === "en") continue;
        const rows = [...texts]
          .filter(([key]) => en.has(key) && !key.startsWith(WALKTHROUGH_TEXT_PREFIX))
          .map(([key, text]) => ({ packId, lang, key, text, source: "pack" }));
        for (const part of chunks(rows)) {
          await tx.packText.deleteMany({
            where: { packId, lang, key: { in: part.map((r) => r.key) } },
          });
          await tx.packText.createMany({ data: part });
        }
        result.fromPack[lang] = rows.length;
      }

      // The AI's work on the previous version stands where the English did not change.
      const pack = await tx.knowledgePack.findUniqueOrThrow({
        where: { id: packId },
        select: { gameKey: true },
      });
      const previous = await tx.knowledgePack.findFirst({
        where: { gameKey: pack.gameKey, id: { not: packId } },
        orderBy: { createdAt: "desc" },
        select: { id: true },
      });
      if (previous) {
        const old = await tx.packText.findMany({
          where: {
            packId: previous.id,
            source: "ai",
            NOT: { key: { startsWith: WALKTHROUGH_TEXT_PREFIX } },
          },
          select: { lang: true, key: true, text: true },
        });
        const before = new Map(
          (
            await tx.packText.findMany({
              where: {
                packId: previous.id,
                lang: "en",
                NOT: { key: { startsWith: WALKTHROUGH_TEXT_PREFIX } },
              },
              select: { key: true, text: true },
            })
          ).map((r) => [r.key, r.text]),
        );
        const carry = old
          .filter((r) => en.has(r.key) && before.get(r.key) === en.get(r.key))
          .map((r) => ({ packId, lang: r.lang, key: r.key, text: r.text, source: "ai" }));
        for (const part of chunks(carry)) {
          const r = await tx.packText.createMany({ data: part, skipDuplicates: true });
          result.carried += r.count;
        }
      }
    },
    { timeout: 120_000 },
  );
  return result;
}

export type WalkthroughTextSync = { added: number; removed: number; carried: number };

/**
 * Keeps `walkthrough.*` English entries in PackText in step with the pack's walkthrough AI notes (5.15).
 * Entries whose English changed or went away drop their translations; unchanged ones carry their AI
 * translations over from the previous pack version. Fast no-op when nothing changed.
 */
export async function syncWalkthroughTexts(
  db: Db,
  packId: string,
  entries: ReadonlyMap<string, string>,
): Promise<WalkthroughTextSync> {
  const wanted = new Map(
    [...entries].filter(([k, v]) => k.startsWith(WALKTHROUGH_TEXT_PREFIX) && v.trim()),
  );
  const existing = await db.packText.findMany({
    where: { packId, lang: "en", key: { startsWith: WALKTHROUGH_TEXT_PREFIX } },
    select: { key: true, text: true },
  });
  const have = new Map(existing.map((r) => [r.key, r.text]));
  const stale = existing.filter((r) => wanted.get(r.key) !== r.text).map((r) => r.key);
  const missing = [...wanted].filter(([k, v]) => have.get(k) !== v);
  if (!stale.length && !missing.length) return { added: 0, removed: 0, carried: 0 };

  let carried = 0;
  await db.$transaction(
    async (tx) => {
      for (const part of chunks(stale))
        await tx.packText.deleteMany({ where: { packId, key: { in: part } } });
      const fresh = missing.map(([key, text]) => ({
        packId,
        lang: "en",
        key,
        text,
        source: "walkthrough",
      }));
      for (const part of chunks(fresh))
        await tx.packText.createMany({ data: part, skipDuplicates: true });

      if (fresh.length) {
        const pack = await tx.knowledgePack.findUniqueOrThrow({
          where: { id: packId },
          select: { gameKey: true },
        });
        const previous = await tx.knowledgePack.findFirst({
          where: { gameKey: pack.gameKey, id: { not: packId } },
          orderBy: { createdAt: "desc" },
          select: { id: true },
        });
        if (previous) {
          const old = await tx.packText.findMany({
            where: {
              packId: previous.id,
              source: "ai",
              key: { startsWith: WALKTHROUGH_TEXT_PREFIX },
            },
            select: { lang: true, key: true, text: true },
          });
          const before = new Map(
            (
              await tx.packText.findMany({
                where: {
                  packId: previous.id,
                  lang: "en",
                  key: { startsWith: WALKTHROUGH_TEXT_PREFIX },
                },
                select: { key: true, text: true },
              })
            ).map((r) => [r.key, r.text]),
          );
          const carry = old
            .filter((r) => wanted.has(r.key) && before.get(r.key) === wanted.get(r.key))
            .map((r) => ({ packId, lang: r.lang, key: r.key, text: r.text, source: "ai" }));
          for (const part of chunks(carry)) {
            const r = await tx.packText.createMany({ data: part, skipDuplicates: true });
            carried += r.count;
          }
        }
      }
    },
    { timeout: 120_000 },
  );
  return { added: missing.length, removed: stale.length, carried };
}

/** English entries with no usable text in `lang` yet: titles, subtitles, walkthrough notes, then descriptions. */
export async function untranslated(
  db: Db,
  packId: string,
  lang: string,
  limit: number,
): Promise<TextEntry[]> {
  return db.$queryRaw<TextEntry[]>`
    SELECT e."key", e."text" FROM "PackText" e
    WHERE e."packId" = ${packId} AND e."lang" = 'en'
      AND NOT EXISTS (
        SELECT 1 FROM "PackText" t
        WHERE t."packId" = e."packId" AND t."lang" = ${lang} AND t."key" = e."key"
          AND (t."text" <> '' OR t."tries" >= ${MAX_TRIES})
      )
    ORDER BY CASE
      WHEN e."key" LIKE '%.title' THEN 0
      WHEN e."key" LIKE '%subtitle' THEN 1
      WHEN e."key" LIKE 'walkthrough.%' THEN 2
      ELSE 3
    END, e."key"
    LIMIT ${limit}`;
}

/**
 * Keeps what the AI returned for the entries it was asked about. A text that breaks the rules, or one
 * the AI left out, counts a try; after MAX_TRIES the entry stays in English. Keys that were not asked
 * about are ignored. Returns how many were kept.
 */
export async function saveTranslations(
  db: Db,
  packId: string,
  lang: string,
  asked: TextEntry[],
  given: TextEntry[],
): Promise<{ kept: number; failed: number }> {
  const text = new Map(given.map((g) => [g.key, g.text]));
  let kept = 0;
  let failed = 0;
  await db.$transaction(async (tx) => {
    for (const a of asked) {
      const t = text.get(a.key);
      const key = { packId_lang_key: { packId, lang, key: a.key } };
      if (t !== undefined && checkTranslation(a.text, t)) {
        await tx.packText.upsert({
          where: key,
          create: { packId, lang, key: a.key, text: t.trim(), source: "ai" },
          update: { text: t.trim(), source: "ai", tries: 0 },
        });
        kept++;
      } else {
        await tx.packText.upsert({
          where: key,
          create: { packId, lang, key: a.key, text: "", source: "failed", tries: 1 },
          update: { tries: { increment: 1 } },
        });
        failed++;
      }
    }
  });
  return { kept, failed };
}

/** The pack's text in a language, by key. Empty for English, which the pack's own data already holds. */
export async function loadTexts(
  db: Db,
  packId: string,
  lang: string,
): Promise<Map<string, string>> {
  if (lang === "en") return new Map();
  const rows = await db.packText.findMany({
    where: { packId, lang, text: { not: "" } },
    select: { key: true, text: true },
  });
  return new Map(rows.map((r) => [r.key, r.text]));
}

/** How far a language is: texts with a translation, of all. */
export async function textProgress(db: Db, packId: string, lang: string) {
  const [total, done] = await Promise.all([
    db.packText.count({ where: { packId, lang: "en" } }),
    db.packText.count({ where: { packId, lang, text: { not: "" } } }),
  ]);
  return { total, done };
}
