// The walkthrough page's pure helpers (5.7): which steps are done, per-chapter progress, search and
// filters. No database and no server code here: the page's client component imports this file. A step
// is done when all its quests are done; the quests are the account's own progress (`/atmons`).
import type {
  DetailKind,
  DetailSource,
  WalkthroughChapter,
  WalkthroughDetail,
  WalkthroughStep,
} from "@questline/minecraft";

export type WtLang = "en" | "fr";

export const DETAIL_LABEL: Record<DetailKind, string> = {
  tip: "Tip",
  warning: "Warning",
  checkpoint: "Checkpoint",
};
const DETAIL_LABEL_FR: Record<DetailKind, string> = {
  tip: "Astuce",
  warning: "Attention",
  checkpoint: "Étape clé",
};
export const detailLabel = (kind: DetailKind, lang: WtLang = "en") =>
  lang === "fr" ? DETAIL_LABEL_FR[kind] : DETAIL_LABEL[kind];

/** A plain character per kind, so the kind reads without colour. */
export const DETAIL_ICON: Record<DetailKind, string> = { tip: "i", warning: "!", checkpoint: "✓" };

export const SOURCE_LABEL: Record<DetailSource, string> = {
  book: "From the quest book",
  rules: "Worked out from the book",
  ai: "AI note",
};
const SOURCE_LABEL_FR: Record<DetailSource, string> = {
  book: "Du livre de quêtes",
  rules: "Déduit du livre",
  ai: "Note IA",
};
export const sourceLabel = (source: DetailSource, lang: WtLang = "en") =>
  lang === "fr" ? SOURCE_LABEL_FR[source] : SOURCE_LABEL[source];

export type Progress = { done: number; total: number };

/** The step's quests that are not done yet, in order. */
export const missingQuests = (step: Pick<WalkthroughStep, "quests">, done: ReadonlySet<string>) =>
  step.quests.filter((q) => !done.has(q));

/** A step is done when every one of its quests is. A step without quests is never done. */
export const stepDone = (step: Pick<WalkthroughStep, "quests">, done: ReadonlySet<string>) =>
  step.quests.length > 0 && missingQuests(step, done).length === 0;

/** Steps done out of the steps that are not optional, and the optional ones done on their own. */
export function chapterProgress(
  chapter: { steps: Pick<WalkthroughStep, "quests" | "optional">[] },
  done: ReadonlySet<string>,
): Progress & { optionalDone: number; optional: number } {
  let d = 0;
  let total = 0;
  let optionalDone = 0;
  let optional = 0;
  for (const s of chapter.steps) {
    const has = stepDone(s, done);
    if (s.optional) {
      optional++;
      if (has) optionalDone++;
    } else {
      total++;
      if (has) d++;
    }
  }
  return { done: d, total, optionalDone, optional };
}

export function overallProgress(
  chapters: { steps: Pick<WalkthroughStep, "quests" | "optional">[] }[],
  done: ReadonlySet<string>,
): Progress & { chaptersDone: number } {
  let d = 0;
  let total = 0;
  let chaptersDone = 0;
  for (const c of chapters) {
    const p = chapterProgress(c, done);
    d += p.done;
    total += p.total;
    if (p.total > 0 && p.done === p.total) chaptersDone++;
  }
  return { done: d, total, chaptersDone };
}

export type Filters = { hideDone: boolean; showOptional: boolean; showSecrets: boolean };
export const DEFAULT_FILTERS: Filters = {
  hideDone: false,
  showOptional: true,
  showSecrets: false,
};

/** Whether the filters let a step show. Completed secrets always show unless done steps are hidden. */
export const passesFilters = (
  step: Pick<WalkthroughStep, "quests" | "optional" | "secret">,
  done: ReadonlySet<string>,
  f: Filters,
) =>
  (f.showOptional || !step.optional) &&
  (!step.secret || f.showSecrets || stepDone(step, done)) &&
  !(f.hideDone && stepDone(step, done));

/** Lower case, accents off and spaces folded, so "Nether" finds "nether" and "e" finds "é". */
export const normalize = (s: string) =>
  s
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();

/** The words of a query: every one must be found, in any order. */
export const terms = (query: string) => normalize(query).split(" ").filter(Boolean);

const detailText = (d: Pick<WalkthroughDetail, "text">) => d.text;

/** All the text of a step that a search looks in. */
export const stepText = (s: WalkthroughStep) =>
  normalize(
    [
      s.title,
      ...s.do.map((l) => l.text),
      ...s.why,
      ...s.bring.map((b) => b.name),
      ...s.details.map(detailText),
    ].join(" \n "),
  );

/** The text of a chapter itself: title, subtitle, intro and its own details. */
export const chapterText = (c: WalkthroughChapter) =>
  normalize([c.title, c.subtitle ?? "", c.intro, ...c.details.map(detailText)].join(" \n "));

const hasAll = (text: string, words: string[]) => words.every((w) => text.includes(w));

export type ChapterView = {
  chapter: WalkthroughChapter;
  /** The steps to list, after the search and the filters. */
  steps: WalkthroughStep[];
  /** The query matched the chapter's own text (so all its steps pass the search). */
  chapterMatch: boolean;
};

/**
 * What to show for a query and filters. A query matching a chapter's own text (its title, say) keeps
 * all of its steps; otherwise only the steps that match. Chapters left with nothing are dropped when
 * a query is set; without one, every chapter stays, even when the filters hide all its steps.
 */
export function visibleChapters(
  chapters: WalkthroughChapter[],
  query: string,
  done: ReadonlySet<string>,
  filters: Filters,
): ChapterView[] {
  const words = terms(query);
  const out: ChapterView[] = [];
  for (const chapter of chapters) {
    const own = words.length > 0 ? chapterText(chapter) : "";
    const chapterMatch = words.length > 0 && hasAll(own, words);
    const steps = chapter.steps.filter(
      (s) =>
        passesFilters(s, done, filters) &&
        (words.length === 0 || chapterMatch || hasAll(`${own} ${stepText(s)}`, words)),
    );
    if (words.length > 0 && steps.length === 0) continue;
    out.push({ chapter, steps, chapterMatch });
  }
  return out;
}

/** Where a quest is shown in the quest book. */
export const questHref = (chapterId: string, quest: string, baseHref = "/atmons") =>
  `${baseHref}?chapter=${encodeURIComponent(chapterId)}#q-${quest}`;

/** The quest's name for a link: the first line of the step about it, else its id. */
export function questLabel(step: Pick<WalkthroughStep, "do">, quest: string): string {
  const line = step.do.find((l) => l.quest === quest);
  return line ? line.text : quest;
}

const fmtCount = (n: number, lang: WtLang) =>
  lang === "fr" ? String(n).replace(/\B(?=(\d{3})+(?!\d))/g, " ") : n.toLocaleString("en-US");

/** What you hold of an item to bring, in words. */
export function holding(
  need: number,
  have: number | null | undefined,
  lang: WtLang = "en",
): string {
  if (have === null || have === undefined) return "";
  if (lang === "fr") {
    if (have >= need) return `vous en avez ${fmtCount(have, "fr")}`;
    if (have === 0) return "vous n'en avez aucun";
    return `vous en avez ${fmtCount(have, "fr")}, encore ${fmtCount(need - have, "fr")}`;
  }
  if (have >= need) return `you have ${fmtCount(have, "en")}`;
  if (have === 0) return "you have none";
  return `you have ${fmtCount(have, "en")}, ${fmtCount(need - have, "en")} to go`;
}

/** Where you are (5.16): the next step to play, its place in the walkthrough, and the one after it. */
export type UpNext<S> = {
  chapterId: string;
  step: S;
  /** 1-based, among every step shown. */
  position: number;
  total: number;
  after: S | null;
};

/**
 * The first step not done, in the walkthrough's order, that counts: not optional, and not a step the AI
 * added that you finished. Null when everything that counts is done.
 */
export function upNext<
  S extends Pick<WalkthroughStep, "id" | "quests" | "optional"> & { tailor?: { added?: unknown } },
>(chapters: { id: string; steps: S[] }[], done: ReadonlySet<string>): UpNext<S> | null {
  const all = chapters.flatMap((c) => c.steps.map((step) => ({ chapterId: c.id, step })));
  const counts = (s: S) => !s.optional && (s.tailor?.added ? true : !stepDone(s, done));
  const at = all.findIndex((e) => counts(e.step));
  if (at < 0) return null;
  const next = all.slice(at + 1).find((e) => counts(e.step));
  return {
    chapterId: all[at]!.chapterId,
    step: all[at]!.step,
    position: at + 1,
    total: all.length,
    after: next?.step ?? null,
  };
}

/** The small markers of a step's row (5.17.1), in the order they show. */
export type StepMark = "3d" | "key" | "warn" | "ai" | "optional" | "secret";

/**
 * What a step's row marks: a build with a 3D model, a checkpoint (KEY: it opens a lot after it), a
 * warning, the AI's change, optional, secret. `models` says whether the step has a build in 3D.
 */
export function stepMarks(
  step: Pick<WalkthroughStep, "details" | "optional" | "secret"> & {
    tailor?: { added?: unknown; moved?: unknown };
  },
  models: boolean,
): StepMark[] {
  const out: StepMark[] = [];
  if (models) out.push("3d");
  if (step.details.some((d) => d.kind === "checkpoint")) out.push("key");
  if (step.details.some((d) => d.kind === "warning")) out.push("warn");
  if (step.tailor?.added || step.tailor?.moved) out.push("ai");
  if (step.secret) out.push("secret");
  else if (step.optional) out.push("optional");
  return out;
}
