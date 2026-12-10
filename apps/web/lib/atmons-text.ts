// The quest book in the player's language (5.5): the pack's own data is English, and a language's texts
// (the pack's own French, or the AI's) are laid over it where they exist. Anything without a
// translation shows in English.
import type { Db } from "@questline/db";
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
