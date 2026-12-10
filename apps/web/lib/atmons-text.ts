// The quest book in the player's language (5.5): the pack's own data is English, and a language's texts
// (the pack's own French, or the AI's) are laid over it where they exist. Anything without a
// translation shows in English.
import { asAccount, type Db } from "@questline/db";
import { descriptionLines, loadTexts, plain } from "@questline/minecraft";

export type Texts = ReadonlyMap<string, string>;
const NONE: Texts = new Map();

// The AI adds translations while the site runs, so a language's texts are read again after a minute.
const TTL_MS = 60_000;
const cache = new Map<string, { at: number; texts: Promise<Texts> }>();

export function packTexts(db: Db, packId: string, lang: string): Promise<Texts> {
  if (lang === "en") return Promise.resolve(NONE);
  const key = `${packId}:${lang}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.texts;
  const texts = loadTexts(db, packId, lang);
  cache.set(key, { at: Date.now(), texts });
  texts.catch(() => cache.delete(key));
  return texts;
}

/** A one-line text: the translation with the game's colour codes taken out, or the English. */
export const line = (t: Texts, key: string, english: string): string => {
  const s = t.get(key);
  return s ? plain(s).trim() || english : english;
};

/** A description as lines, the same way the English is made. */
export const lines = (t: Texts, key: string, english: string[]): string[] => {
  const s = t.get(key);
  if (!s) return english;
  const out = descriptionLines(s.split("\n"));
  return out.length ? out : english;
};

type QuestLike = {
  id: string;
  title: string;
  subtitle?: string;
  description: string[];
  tasks: { id: string; title: string }[];
};

/** A quest with its title, subtitle, description and task names in the language, where translated. */
export function overlayQuest<Q extends QuestLike>(q: Q, t: Texts): Q {
  if (!t.size) return q;
  return {
    ...q,
    title: line(t, `quest.${q.id}.title`, q.title),
    ...(q.subtitle ? { subtitle: line(t, `quest.${q.id}.quest_subtitle`, q.subtitle) } : {}),
    description: lines(t, `quest.${q.id}.quest_desc`, q.description),
    tasks: q.tasks.map((x) => ({ ...x, title: line(t, `task.${x.id}.title`, x.title) })),
  };
}

export type TranslationKind = "titles" | "subtitles" | "descriptions" | "walkthrough";
export type TranslationStatus = {
  lang: string;
  total: number;
  done: number;
  /** Texts the AI could not translate within the rules; they stay in English. */
  failed: number;
  kinds: { kind: TranslationKind; total: number; done: number }[];
  /** Texts the AI added in the last ten minutes, per minute; 0 when nothing moves. */
  perMinute: number;
  /** Minutes left at that pace, or null when it does not move. */
  etaMinutes: number | null;
  /** A translate run is queued or running. */
  active: boolean;
};

const WINDOW_MIN = 10;

/** How far a language is, by kind of text, and how fast the AI is going (5.5.1). */
export async function translationStatus(
  db: Db,
  accountId: string,
  packId: string,
  lang: string,
): Promise<TranslationStatus> {
  const rows = await db.$queryRaw<
    { kind: TranslationKind; total: bigint; done: bigint; failed: bigint }[]
  >`
    SELECT CASE WHEN e."key" LIKE 'walkthrough.%' THEN 'walkthrough'
                WHEN e."key" LIKE '%.quest_desc' THEN 'descriptions'
                WHEN e."key" LIKE '%subtitle' THEN 'subtitles' ELSE 'titles' END AS kind,
           count(*) AS total,
           count(*) FILTER (WHERE t."text" <> '') AS done,
           count(*) FILTER (WHERE t."text" = '' AND t."tries" >= 3) AS failed
    FROM "PackText" e
    LEFT JOIN "PackText" t ON t."packId" = e."packId" AND t."lang" = ${lang} AND t."key" = e."key"
    WHERE e."packId" = ${packId} AND e."lang" = 'en'
    GROUP BY 1`;
  const order: TranslationKind[] = ["titles", "subtitles", "descriptions", "walkthrough"];
  const kinds = order
    .map((kind) => {
      const r = rows.find((x) => x.kind === kind);
      return { kind, total: Number(r?.total ?? 0), done: Number(r?.done ?? 0) };
    })
    .filter((k) => k.kind !== "walkthrough" || k.total > 0);
  const total = kinds.reduce((n, k) => n + k.total, 0);
  const done = kinds.reduce((n, k) => n + k.done, 0);
  const failed = rows.reduce((n, r) => n + Number(r.failed), 0);
  const since = new Date(Date.now() - WINDOW_MIN * 60_000);
  const recent = await db.packText.count({
    where: { packId, lang, source: "ai", updatedAt: { gte: since } },
  });
  const perMinute = Math.round((recent / WINDOW_MIN) * 10) / 10;
  const left = total - done - failed;
  const active =
    (await asAccount(db, accountId, (tx) =>
      tx.aiRun.count({
        where: { accountId, job: "translate", outcome: { in: ["QUEUED", "RUNNING"] } },
      }),
    )) > 0;
  return {
    lang,
    total,
    done,
    failed,
    kinds,
    perMinute,
    etaMinutes: perMinute > 0 && left > 0 ? Math.ceil(left / perMinute) : null,
    active,
  };
}
