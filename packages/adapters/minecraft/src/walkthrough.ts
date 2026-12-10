// The default walkthrough (5.6): one written route through the whole quest book, the same for every
// player. Pure: it takes the parsed book, so it runs the same in tests, in the import script and on any
// pack.
//
//   chapters  in an order that respects the book: the game's order, moved only where a chapter needs a
//             quest of a chapter the game shows later
//   steps     a chapter's quests in dependency order, the ones opened by the same quests at the same
//             depth kept together (at most STEP_MAX), each step linking its quest ids
//   a step    what to do (one line per task), why (what it opens, what it gives), what to bring (the
//             items its tasks ask for), and its details: tips, warnings and checkpoints
//
// Everything here comes from the quest book: the pack's own descriptions (source "book") and rules over
// its dependencies, task types and rewards (source "rules"). The AI may add notes later, through
// `checkNotes` (source "ai"). Recipes and wiki facts are not invented here: no recipe export or wiki
// source exists yet, and `WALKTHROUGH_SOURCES` says so.
import {
  descriptionLines,
  humanize,
  plain,
  type Chapter,
  type Quest,
  type QuestBook,
  type QuestReward,
} from "./book";
import { questOf, type PackContent, type QuestCriteria } from "./graph";
import { questMinutes } from "./route";
import { WALKTHROUGH_TEXT_PREFIX } from "./texts";

/** Languages with built-in rules templates for the default walkthrough (5.13). */
export const WALKTHROUGH_LANGS = ["en", "fr"] as const;
export type WalkthroughLang = (typeof WALKTHROUGH_LANGS)[number];
export const walkthroughLang = (lang?: string): WalkthroughLang => (lang === "fr" ? "fr" : "en");

/** Bumped when the shape below changes, so a reader can tell an old walkthrough from a new one. */
export const WALKTHROUGH_FORMAT = 1;
/** At most this many quests in one step. */
export const STEP_MAX = 6;
/** An item hand-in this large is worth automating rather than gathering by hand. */
export const BULK_COUNT = 1000;

export type DetailKind = "tip" | "warning" | "checkpoint";
export const DETAIL_KINDS: readonly DetailKind[] = ["tip", "warning", "checkpoint"];
/** book: the pack's own text; rules: worked out from the book; ai: the AI's note, after `checkNotes`. */
export type DetailSource = "book" | "rules" | "ai";

export type WalkthroughDetail = {
  kind: DetailKind;
  text: string;
  source: DetailSource;
  /** The quest it is about, when it is about one. */
  quest?: string;
};

export type BringItem = {
  /** An item id ("minecraft:glowstone"), or the pack's filter or tag when the task takes several. */
  item: string;
  name: string;
  count: number;
  source: "book" | "ai";
};

export type WalkthroughLine = { quest: string; text: string; optional?: boolean };

export type WalkthroughStep = {
  /** Stable: the id of its first quest. */
  id: string;
  title: string;
  /** The quest ids it covers, in order. The step is done when they are. */
  quests: string[];
  /** Every quest in it is optional. */
  optional: boolean;
  /** Optional quest(s) hidden in the quest book until done (5.14). */
  secret?: boolean;
  /** What to do: a line per task. */
  do: WalkthroughLine[];
  /** Why: what it opens and what it gives. */
  why: string[];
  /** What to bring: the items its tasks ask for. */
  bring: BringItem[];
  /** A rough guide before the player's own pace is known (the pathfinder's task defaults). */
  minutes: number;
  details: WalkthroughDetail[];
  /** A short fingerprint of what the rules wrote, so a note written for an older step is dropped. */
  sig: string;
};

export type WalkthroughChapter = {
  id: string;
  title: string;
  subtitle?: string;
  group: string;
  groupTitle?: string;
  /** 0 for the first chapter of the walkthrough. */
  position: number;
  intro: string;
  /** Chapters with quests this one needs. */
  needs: string[];
  minutes: number;
  quests: number;
  steps: WalkthroughStep[];
  /** About the chapter as a whole. */
  details: WalkthroughDetail[];
  /** Item ids the chapter's quests name (tasks, rewards, icons): the only items a note may add. */
  items: string[];
};

export type WalkthroughSource = {
  id: "quest_book" | "recipes" | "wiki" | "ai";
  used: boolean;
  note: string;
};

/** What the walkthrough is built from, and what it is not built from yet. */
export const WALKTHROUGH_SOURCES: readonly WalkthroughSource[] = [
  {
    id: "quest_book",
    used: true,
    note: "The pack's quest book: chapter order, dependencies, task types, rewards and the pack's own descriptions.",
  },
  {
    id: "recipes",
    used: false,
    note: "Not available yet: the recipe export (/ql export in the Questline Link mod) is not built, so no material trees.",
  },
  {
    id: "wiki",
    used: false,
    note: "Not used: no wiki source is set up, and nothing is taken from memory.",
  },
  {
    id: "ai",
    used: true,
    note: "Optional notes from the runner's walkthrough job, kept only when they pass the validator.",
  },
];

export type Walkthrough = {
  format: number;
  packVersion?: string;
  chapters: WalkthroughChapter[];
  counts: { chapters: number; steps: number; quests: number; details: number };
  sources: readonly WalkthroughSource[];
};

// --- Small helpers -------------------------------------------------------------------------------

/** Integer formatted for display: commas in English, plain spaces in French (safe in chat and search). */
const num = (n: number, lang: WalkthroughLang = "en") =>
  lang === "fr" ? String(n).replace(/\B(?=(\d{3})+(?!\d))/g, " ") : n.toLocaleString("en-US");

/** "A", "A and B", "A, B and C", "A, B, C and 4 more"; "or" in place of "and" when asked. */
export function listOf(
  names: string[],
  max = 3,
  word: "and" | "or" = "and",
  lang: WalkthroughLang = "en",
): string {
  const n = names.length;
  if (n <= 1) return names[0] ?? "";
  const join = lang === "fr" ? (word === "or" ? "ou" : "et") : word;
  if (n <= max) return `${names.slice(0, -1).join(", ")} ${join} ${names[n - 1]}`;
  const rest = n - max;
  const more = lang === "fr" ? `${rest} ${rest === 1 ? "autre" : "autres"}` : `${rest} more`;
  return `${names.slice(0, max).join(", ")} ${join} ${more}`;
}

const plural = (n: number, one: string, many = `${one}s`, lang: WalkthroughLang = "en") =>
  `${num(n, lang)} ${n === 1 ? one : many}`;

/** "45 min", "2 h", "3 h 20 min". */
export function duration(minutes: number): string {
  const m = Math.max(1, Math.round(minutes));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const r = m % 60;
  return r ? `${h} h ${r} min` : `${h} h`;
}

/** FNV-1a over the text, as 8 hex digits: small, stable, and the same in Node and the browser. */
export function fingerprint(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

/** The count prefix the book's task titles carry, "16× ", taken off. */
const withoutCount = (title: string) => title.replace(/^[\d, ]+× /, "");

// --- What a quest asks and gives -----------------------------------------------------------------

/** A task as a line to follow. The book's titles already say most of it; item tasks get a verb. */
function taskLine(type: string, title: string, lang: WalkthroughLang = "en"): string {
  if (lang === "fr") {
    switch (type) {
      case "item":
        return `Obtenir ${title}`;
      case "checkmark":
        return title === "Check this off" ? "Cocher dans le livre de quêtes" : title;
      case "kill":
        return title.startsWith("Kill ")
          ? `Tuer ${title.slice(5).replace(/\bmobs$/, "monstres")}`
          : title;
      case "dimension":
      case "biome":
        return title.startsWith("Visit ") ? `Visiter ${title.slice(6)}` : title;
      case "structure":
        return title.startsWith("Find ") ? `Trouver ${title.slice(5)}` : title;
      case "observation":
        return title.startsWith("Look at ") ? `Observer ${title.slice(8)}` : title;
      case "location":
        return title === "Reach a place" ? "Atteindre un lieu" : title;
      case "advancement":
        return title.startsWith("Advancement: ") ? `Obtenir le progrès ${title.slice(13)}` : title;
      case "forge_energy":
        return title.startsWith("Store ") ? `Stocker ${title.slice(6)}` : title;
      case "xp": {
        const pts = /^Gain (\d+) XP points$/.exec(title);
        if (pts) return `Gagner ${pts[1]} points d'XP`;
        const lvls = /^Gain (\d+) levels$/.exec(title);
        if (lvls) return `Gagner ${plural(Number(lvls[1]), "niveau", "niveaux", "fr")}`;
        return title;
      }
      case "gamestage":
        return title.startsWith("Stage: ") ? `Étape : ${title.slice(7)}` : title;
      case "custom":
        return title === "Special task" ? "Tâche spéciale" : title;
      default:
        return title;
    }
  }
  switch (type) {
    case "item":
      return `Get ${title}`;
    case "checkmark":
      return title === "Check this off" ? "Check it off in the quest book" : title;
    case "observation":
    case "kill":
    case "dimension":
    case "biome":
    case "structure":
    case "location":
      return title;
    case "advancement":
      return title.startsWith("Advancement: ") ? `Earn the advancement ${title.slice(13)}` : title;
    default:
      return title;
  }
}

/** A reward in a few words, or null when it is only a message. */
export function rewardText(r: QuestReward, lang: WalkthroughLang = "en"): string | null {
  switch (r.type) {
    case "item":
      return r.item
        ? `${r.count && r.count > 1 ? `${num(r.count, lang)}× ` : ""}${r.title ?? humanize(r.item)}`
        : (r.title ?? null);
    case "xp":
      return `${num(r.xp ?? 0, lang)} XP`;
    case "xp_levels":
      return lang === "fr"
        ? plural(r.levels ?? 0, "niveau", "niveaux", "fr")
        : plural(r.levels ?? 0, "level");
    case "random":
    case "loot":
    case "all_table":
      if (lang === "fr")
        return r.tableTitle ? `un tirage dans ${r.tableTitle}` : "un tirage de butin";
      return r.tableTitle ? `a draw from ${r.tableTitle}` : "a loot draw";
    case "choice":
      if (lang === "fr")
        return r.tableTitle ? `un objet au choix (${r.tableTitle})` : "un objet au choix";
      return r.tableTitle ? `an item of your choice (${r.tableTitle})` : "an item of your choice";
    case "toast":
      return null;
    default:
      return r.title ?? null;
  }
}

// --- Chapter order -------------------------------------------------------------------------------

/**
 * The chapters in walkthrough order: the game's order, except that a chapter comes after the chapters
 * whose quests it needs. Where chapters need each other both ways, the game's order decides.
 */
export function chapterOrder(book: QuestBook): Chapter[] {
  const chapterOf = new Map(book.quests.map((q) => [q.id, q.chapter]));
  const index = new Map(book.chapters.map((c, i) => [c.id, i]));
  const needs = new Map(book.chapters.map((c) => [c.id, new Set<string>()]));
  for (const q of book.quests) {
    for (const d of q.dependencies) {
      const from = chapterOf.get(d);
      if (from && from !== q.chapter && needs.has(q.chapter)) needs.get(q.chapter)!.add(from);
    }
  }
  const placed = new Set<string>();
  const out: Chapter[] = [];
  while (out.length < book.chapters.length) {
    const left = book.chapters.filter((c) => !placed.has(c.id));
    // The first chapter, in the game's order, whose needs are all placed; on a loop, the first one left.
    const next =
      left.find((c) => [...needs.get(c.id)!].every((n) => placed.has(n))) ??
      left.sort((a, b) => index.get(a.id)! - index.get(b.id)!)[0]!;
    placed.add(next.id);
    out.push(next);
  }
  return out;
}

// --- Steps ---------------------------------------------------------------------------------------

/**
 * A chapter's quests as steps: in the chapter's dependency order, the quests opened by the same quests
 * of the chapter, at the same depth, equally optional and equally secret, kept together up to STEP_MAX.
 */
export function groupSteps(quests: Quest[]): Quest[][] {
  const inChapter = new Set(quests.map((q) => q.id));
  const depth = new Map<string, number>();
  const byId = new Map(quests.map((q) => [q.id, q]));
  const depthOf = (id: string, seen = new Set<string>()): number => {
    const known = depth.get(id);
    if (known !== undefined) return known;
    if (seen.has(id)) return 0;
    seen.add(id);
    let d = 0;
    for (const dep of byId.get(id)!.dependencies)
      if (inChapter.has(dep)) d = Math.max(d, depthOf(dep, seen) + 1);
    depth.set(id, d);
    return d;
  };
  const groups: Quest[][] = [];
  const open = new Map<string, Quest[]>();
  for (const q of quests) {
    const parents = q.dependencies.filter((d) => inChapter.has(d)).sort();
    const key = `${depthOf(q.id)}|${q.optional}|${isSecretQuest(q)}|${parents.join(",")}`;
    const g = open.get(key);
    if (g && g.length < STEP_MAX) g.push(q);
    else {
      const fresh = [q];
      groups.push(fresh);
      open.set(key, fresh);
    }
  }
  return groups;
}

// --- The walkthrough -----------------------------------------------------------------------------

/** Why an invisible optional quest was classified the way it was (5.14). */
export type HiddenQuestKind = "editor" | "leftover" | "secret";

const EDITOR_NOTE =
  /\b(all\s*rights\s*reserved|quests\s+by\s+allthemods|in\s+editing\s+mode|allthemods\s+(?:staff|team))\b/i;

/**
 * Classifies an invisible optional quest by its quest-book signals (5.14):
 * - "editor": checkmark-only copyright/authoring note with no dependencies
 * - "leftover": untitled, empty checkmark-only placeholder with no text, rewards or dependencies
 * - "secret": player-facing secret, easter egg or hidden challenge
 */
export function hiddenQuestKind(
  q: Pick<
    Quest,
    "title" | "titled" | "subtitle" | "description" | "dependencies" | "tasks" | "rewards"
  >,
): HiddenQuestKind {
  const checkmarksOnly = q.tasks.every((t) => t.type === "checkmark");
  if (checkmarksOnly && q.dependencies.length === 0) {
    const text = [q.title, q.subtitle ?? "", ...q.description, ...q.tasks.map((t) => t.title)].join(
      "\n",
    );
    if (EDITOR_NOTE.test(text)) return "editor";
    if (!q.titled && !q.subtitle && !q.description.length && !q.rewards.length) return "leftover";
  }
  return "secret";
}

/** An optional quest kept invisible in the quest book until done (5.14). */
export const isSecretQuest = (q: Pick<Quest, "hidden" | "optional">) =>
  q.hidden === "invisible" && q.optional;

/**
 * Whether a quest has a place in the walkthrough. Invisible optional editor notes and blank dev
 * leftovers are left out; player secrets and easter eggs stay as marked optional steps (5.14).
 */
export const inWalkthrough = (
  q: Pick<
    Quest,
    | "hidden"
    | "optional"
    | "title"
    | "titled"
    | "subtitle"
    | "description"
    | "dependencies"
    | "tasks"
    | "rewards"
  >,
) => !(isSecretQuest(q) && hiddenQuestKind(q) !== "secret");

export function buildWalkthrough(
  book: QuestBook,
  packVersion?: string,
  lang: string = "en",
): Walkthrough {
  const l = walkthroughLang(lang);
  const fr = l === "fr";
  const quests = new Map(book.quests.map((q) => [q.id, q]));
  const chapters = new Map(book.chapters.map((c) => [c.id, c]));
  const groups = new Map(book.groups.map((g) => [g.id, g.title]));
  // A chapter with nothing to show (only editor notes, say) has no place either.
  const order = chapterOrder(book).filter((c) =>
    c.quests.some((id) => quests.has(id) && inWalkthrough(quests.get(id)!)),
  );
  const position = new Map(order.map((c, i) => [c.id, i]));
  const opens = new Map<string, string[]>();
  for (const q of book.quests)
    // Do not advertise hidden optional secrets under the parent quest's "Opens ..." line (5.14).
    if (inWalkthrough(q) && !isSecretQuest(q))
      for (const d of q.dependencies) opens.set(d, [...(opens.get(d) ?? []), q.id]);
  const title = (id: string) => quests.get(id)?.title ?? id;
  const chapterTitle = (id: string) => chapters.get(id)?.title ?? id;

  const out: WalkthroughChapter[] = order.map((chapter, at) => {
    const list = chapter.quests
      .map((id) => quests.get(id))
      .filter((q): q is Quest => !!q && inWalkthrough(q));
    const needs = [
      ...new Set(
        list.flatMap((q) =>
          q.dependencies
            .map((d) => quests.get(d)?.chapter)
            .filter((c): c is string => !!c && c !== chapter.id && position.has(c)),
        ),
      ),
    ].sort((a, b) => position.get(a)! - position.get(b)!);

    const steps: WalkthroughStep[] = groupSteps(list).map((group) => {
      const ids = group.map((q) => q.id);
      const own = new Set(ids);
      const multi = group.length > 1;

      const doLines: WalkthroughLine[] = group.flatMap((q) =>
        q.tasks.map((t, i) => ({
          quest: q.id,
          // A quest named after its first task needs no name in front of that task.
          text: `${multi && (q.titled || i > 0) ? `${q.title}${fr ? " : " : ": "}` : ""}${taskLine(t.type, t.title, l)}`,
          ...(t.optional ? { optional: true } : {}),
        })),
      );

      const opened = [...new Set(group.flatMap((q) => opens.get(q.id) ?? []))].filter(
        (id) => !own.has(id),
      );
      const elsewhere = [
        ...new Set(opened.map((id) => quests.get(id)!.chapter).filter((c) => c !== chapter.id)),
      ];
      const why: string[] = [];
      if (opened.length)
        why.push(
          fr
            ? `Débloque ${plural(opened.length, "quête", "quêtes", "fr")} : ${listOf(opened.map(title), 3, "and", "fr")}.`
            : `Opens ${plural(opened.length, "quest")}: ${listOf(opened.map(title))}.`,
        );
      if (elsewhere.length)
        why.push(
          fr
            ? `Mène vers ${listOf(elsewhere.map(chapterTitle), 3, "and", "fr")}.`
            : `Leads into ${listOf(elsewhere.map(chapterTitle))}.`,
        );
      const rewards = group
        .flatMap((q) => q.rewards.map((r) => rewardText(r, l)))
        .filter((r): r is string => !!r);
      if (rewards.length)
        why.push(
          fr
            ? `Récompenses : ${listOf([...new Set(rewards)], 4, "and", "fr")}.`
            : `Rewards: ${listOf([...new Set(rewards)], 4)}.`,
        );
      const secret = group.every(isSecretQuest);
      if (!why.length)
        why.push(
          secret
            ? fr
              ? "Secret optionnel : caché dans le livre de quêtes jusqu'à ce qu'il soit terminé."
              : "Optional secret: hidden in the quest book until it is done."
            : group.every((q) => q.optional)
              ? fr
                ? "Optionnel : pour terminer tout le livre."
                : "Optional: for the full book."
              : fr
                ? "Compte pour l'avancement du chapitre."
                : "Counts toward the chapter.",
        );

      const bring = new Map<string, BringItem>();
      for (const q of group)
        for (const t of q.tasks) {
          if (t.type !== "item" || !t.target || t.optional) continue;
          const have = bring.get(t.target);
          const count = t.count ?? 1;
          if (have) have.count += count;
          else
            bring.set(t.target, {
              item: t.target,
              name: withoutCount(t.title),
              count,
              source: "book",
            });
        }

      const details: WalkthroughDetail[] = [];
      for (const q of group) {
        if (q.description.length)
          details.push({
            kind: "tip",
            text: q.description.join("\n"),
            source: "book",
            quest: q.id,
          });
        // With several quests in the step, a detail says which one it is about.
        const say = (text: string) =>
          multi
            ? `${q.title}${fr ? " : " : ": "}${text}`
            : `${text[0]!.toUpperCase()}${text.slice(1)}`;
        const later = q.dependencies.filter((d) => {
          const c = quests.get(d)?.chapter;
          return c && c !== chapter.id && position.get(c)! > at;
        });
        for (const d of later)
          details.push({
            kind: "warning",
            text: say(
              fr
                ? `nécessite ${title(d)} dans ${chapterTitle(quests.get(d)!.chapter)}, plus loin dans ce guide.`
                : `needs ${title(d)} from ${chapterTitle(quests.get(d)!.chapter)}, later in this walkthrough.`,
            ),
            source: "rules",
            quest: q.id,
          });
        if (q.dependencies.length > 1 && q.requirement.startsWith("one_"))
          details.push({
            kind: "tip",
            text: say(
              fr
                ? `une seule quête parmi ${listOf(q.dependencies.map(title), 4, "or", "fr")} suffit pour la débloquer.`
                : `any one of ${listOf(q.dependencies.map(title), 4, "or")} opens it.`,
            ),
            source: "rules",
            quest: q.id,
          });
        else if (q.minRequired && q.minRequired < q.dependencies.length)
          details.push({
            kind: "tip",
            text: say(
              fr
                ? `${plural(q.minRequired, "quête", "quêtes", "fr")} parmi les ${q.dependencies.length} précédentes ${q.minRequired === 1 ? "suffit" : "suffisent"} pour la débloquer.`
                : `any ${q.minRequired} of the ${q.dependencies.length} quests before it ${q.minRequired === 1 ? "opens" : "open"} it.`,
            ),
            source: "rules",
            quest: q.id,
          });
        if (q.sequentialTasks)
          details.push({
            kind: "warning",
            text: say(
              fr ? `faites ses tâches dans l'ordre indiqué.` : `do its tasks in the order shown.`,
            ),
            source: "rules",
            quest: q.id,
          });
        if (q.hidden === "invisible")
          details.push({
            kind: "tip",
            text: say(
              fr
                ? `cachée dans le livre de quêtes jusqu'à ce qu'elle soit terminée.`
                : `hidden in the quest book until it is done.`,
            ),
            source: "rules",
            quest: q.id,
          });
        if (q.repeatable)
          details.push({
            kind: "tip",
            text: say(
              fr
                ? `répétable : peut être refaite pour sa récompense.`
                : `repeatable: it can be done again for its reward.`,
            ),
            source: "rules",
            quest: q.id,
          });
        if (q.rewards.some((r) => r.type === "choice"))
          details.push({
            kind: "tip",
            text: say(
              fr
                ? `vous choisissez un objet parmi ses récompenses.`
                : `you pick one item of its reward.`,
            ),
            source: "rules",
            quest: q.id,
          });
        for (const t of q.tasks)
          if (t.type === "item" && (t.count ?? 1) >= BULK_COUNT)
            details.push({
              kind: "warning",
              text: say(
                fr
                  ? `${t.title} représente beaucoup à récolter à la main : mieux vaut l'automatiser d'abord.`
                  : `${t.title} is a lot to gather by hand: worth automating first.`,
              ),
              source: "rules",
              quest: q.id,
            });
      }
      for (const c of elsewhere)
        details.push({
          kind: "checkpoint",
          text: fr ? `Cela débloque ${chapterTitle(c)}.` : `This opens ${chapterTitle(c)}.`,
          source: "rules",
        });

      const stepTitle = multi
        ? listOf(
            group.map((q) => q.title),
            3,
            "and",
            l,
          )
        : group[0]!.title;
      const body = {
        title: stepTitle,
        quests: ids,
        ...(secret ? { secret: true } : {}),
        do: doLines,
        why,
        bring: [...bring.values()],
        details,
      };
      return {
        id: ids[0]!,
        title: stepTitle,
        quests: ids,
        optional: group.every((q) => q.optional),
        ...(secret ? { secret: true } : {}),
        do: doLines,
        why,
        bring: body.bring,
        minutes: group.reduce((sum, q) => sum + questMinutes(q), 0),
        details,
        sig: fingerprint(JSON.stringify(body)),
      };
    });

    const optional = list.filter((q) => q.optional).length;
    const minutes = steps.filter((s) => !s.optional).reduce((sum, s) => sum + s.minutes, 0);
    const last = [...steps].reverse().find((s) => !s.optional) ?? steps[steps.length - 1];
    if (last)
      last.details.push({
        kind: "checkpoint",
        text: fr
          ? `${chapter.title} terminé : ${plural(list.length - optional, "quête", "quêtes", "fr")}${optional ? `, plus ${plural(optional, "optionnelle", "optionnelles", "fr")}` : ""}.`
          : `${chapter.title} done: ${plural(list.length - optional, "quest")}${optional ? `, plus ${optional} optional` : ""}.`,
        source: "rules",
      });

    const details: WalkthroughDetail[] = [];
    const later = needs.filter((n) => position.get(n)! > at);
    if (later.length)
      details.push({
        kind: "warning",
        text: fr
          ? `Certaines quêtes ici dépendent de ${listOf(later.map(chapterTitle), 3, "and", "fr")}, plus loin dans ce guide : revenez une fois celles-ci terminées.`
          : `Some quests here wait on ${listOf(later.map(chapterTitle))}, later in this walkthrough: come back once those are done.`,
        source: "rules",
      });

    const earlier = needs.filter((n) => position.get(n)! < at);
    const intro = fr
      ? [
          `${plural(list.length, "quête", "quêtes", "fr")} en ${plural(steps.length, "étape", "étapes", "fr")}` +
            (optional ? ` (${plural(optional, "optionnelle", "optionnelles", "fr")})` : "") +
            `, environ ${duration(minutes)} selon le guide.`,
          earlier.length
            ? ` Nécessite d'abord ${listOf(earlier.map(chapterTitle), 3, "and", "fr")}.`
            : "",
        ].join("")
      : [
          `${plural(list.length, "quest")} in ${plural(steps.length, "step")}` +
            (optional ? ` (${optional} optional)` : "") +
            `, about ${duration(minutes)} by the guide.`,
          earlier.length ? ` Needs ${listOf(earlier.map(chapterTitle))} first.` : "",
        ].join("");

    return {
      id: chapter.id,
      title: chapter.title,
      ...(chapter.subtitle ? { subtitle: chapter.subtitle } : {}),
      group: chapter.group,
      ...(groups.get(chapter.group) ? { groupTitle: groups.get(chapter.group) } : {}),
      position: at,
      intro,
      needs,
      minutes,
      quests: list.length,
      steps,
      details,
      items: [...chapterItems(book, chapter.id)].sort(),
    };
  });

  return assemble(out, packVersion);
}

/** The walkthrough around its chapters, with its counts. */
export function assemble(chapters: WalkthroughChapter[], packVersion?: string): Walkthrough {
  const steps = chapters.flatMap((c) => c.steps);
  return {
    format: WALKTHROUGH_FORMAT,
    ...(packVersion ? { packVersion } : {}),
    chapters,
    counts: {
      chapters: chapters.length,
      steps: steps.length,
      quests: steps.reduce((n, s) => n + s.quests.length, 0),
      details:
        steps.reduce((n, s) => n + s.details.length, 0) +
        chapters.reduce((n, c) => n + c.details.length, 0),
    },
    sources: WALKTHROUGH_SOURCES,
  };
}

// --- The AI's notes --------------------------------------------------------------------------------

/** What the AI may add to a step: details, a line of why, items to bring. Nothing is replaced. */
export type StepNotes = {
  /** The `sig` of the step the notes were written for. */
  sig: string;
  why?: string;
  details: { kind: DetailKind; text: string }[];
  bring: { item: string; count: number }[];
};

/** A chapter's notes: by step id, and a line for the chapter. */
export type ChapterNotes = { intro?: string; steps: Record<string, StepNotes> };

export const NOTE_LIMITS = {
  detailsPerStep: 4,
  bringPerStep: 8,
  text: [8, 400] as const,
  why: 300,
  intro: 600,
  lines: 3,
  count: 100_000,
};

const ITEM_ID = /^[a-z0-9_.-]+:[a-z0-9_./-]+$/;

/** Why a note's text is turned down, or null when it may be shown. */
export function textProblem(text: string, max: number): string | null {
  const t = text.trim();
  if (t.length < NOTE_LIMITS.text[0]) return "too short";
  if (t.length > max) return "too long";
  if (t.split("\n").length > NOTE_LIMITS.lines) return "too many lines";
  if (/https?:\/\/|www\.|\]\(/i.test(t)) return "a link";
  if (/§|(?<!\\)&[0-9a-fk-or]|[{}<>]/i.test(t)) return "formatting codes or markup";
  return null;
}

/** The items a chapter's quests name (tasks, rewards, icons): the only items a note may ask to bring. */
export function chapterItems(book: QuestBook, chapter: string): Set<string> {
  const out = new Set<string>();
  const c = book.chapters.find((x) => x.id === chapter);
  if (c?.icon) out.add(c.icon);
  for (const q of book.quests) {
    if (q.chapter !== chapter) continue;
    if (q.icon) out.add(q.icon);
    for (const t of q.tasks)
      if (t.type === "item" && t.target && ITEM_ID.test(t.target)) out.add(t.target);
    for (const r of q.rewards) if (r.item) out.add(r.item);
  }
  return out;
}

/**
 * The AI's answer for some steps of a chapter, checked: only the steps it was asked about, details of a
 * known kind in plain short text with no links or markup, items to bring that the chapter's quests name,
 * whole counts. What breaks a rule is left out and listed in `rejected`; the rest is kept.
 */
export function checkNotes(
  chapter: Pick<WalkthroughChapter, "steps" | "items">,
  asked: string[],
  given: unknown,
): { notes: ChapterNotes; kept: string[]; rejected: string[] } {
  const items = new Set(chapter.items);
  const rejected: string[] = [];
  const kept: string[] = [];
  const notes: ChapterNotes = { steps: {} };
  const steps = new Map(chapter.steps.map((s) => [s.id, s]));
  const wanted = new Set(asked);
  const g = (given ?? {}) as { intro?: unknown; steps?: unknown };

  if (typeof g.intro === "string" && g.intro.trim()) {
    const p = textProblem(g.intro, NOTE_LIMITS.intro);
    if (p) rejected.push(`intro: ${p}`);
    else notes.intro = g.intro.trim();
  }
  for (const raw of Array.isArray(g.steps) ? g.steps : []) {
    const s = (raw ?? {}) as { step?: unknown; why?: unknown; details?: unknown; bring?: unknown };
    const id = typeof s.step === "string" ? s.step : "";
    const step = steps.get(id);
    if (!step || !wanted.has(id)) {
      rejected.push(`step ${id || "?"}: not asked about`);
      continue;
    }
    if (notes.steps[id]) {
      rejected.push(`step ${id}: given twice`);
      continue;
    }
    const out: StepNotes = { sig: step.sig, details: [], bring: [] };
    if (typeof s.why === "string" && s.why.trim()) {
      const p = textProblem(s.why, NOTE_LIMITS.why);
      if (p) rejected.push(`step ${id} why: ${p}`);
      else out.why = s.why.trim();
    }
    const seen = new Set<string>();
    for (const d of Array.isArray(s.details) ? s.details : []) {
      const { kind, text } = (d ?? {}) as { kind?: unknown; text?: unknown };
      if (typeof kind !== "string" || !DETAIL_KINDS.includes(kind as DetailKind)) {
        rejected.push(`step ${id} detail: kind ${String(kind)}`);
        continue;
      }
      if (typeof text !== "string") {
        rejected.push(`step ${id} detail: no text`);
        continue;
      }
      const p = textProblem(text, NOTE_LIMITS.text[1]);
      if (p) {
        rejected.push(`step ${id} detail: ${p}`);
        continue;
      }
      const key = text.trim().toLowerCase();
      if (seen.has(key)) continue;
      if (out.details.length >= NOTE_LIMITS.detailsPerStep) {
        rejected.push(`step ${id} detail: more than ${NOTE_LIMITS.detailsPerStep}`);
        continue;
      }
      seen.add(key);
      out.details.push({ kind: kind as DetailKind, text: text.trim() });
    }
    const already = new Set(step.bring.map((b) => b.item));
    for (const b of Array.isArray(s.bring) ? s.bring : []) {
      const { item, count } = (b ?? {}) as { item?: unknown; count?: unknown };
      if (typeof item !== "string" || !ITEM_ID.test(item) || !items.has(item)) {
        rejected.push(`step ${id} bring: ${String(item)} is not an item of this chapter`);
        continue;
      }
      if (
        typeof count !== "number" ||
        !Number.isInteger(count) ||
        count < 1 ||
        count > NOTE_LIMITS.count
      ) {
        rejected.push(`step ${id} bring: count ${String(count)}`);
        continue;
      }
      if (already.has(item)) continue;
      if (out.bring.length >= NOTE_LIMITS.bringPerStep) {
        rejected.push(`step ${id} bring: more than ${NOTE_LIMITS.bringPerStep}`);
        continue;
      }
      already.add(item);
      out.bring.push({ item, count });
    }
    notes.steps[id] = out;
    kept.push(id);
  }
  return { notes, kept, rejected };
}

/** Notes still good for the chapter as the rules wrote it now: a step that changed drops its note. */
export function currentNotes(
  chapter: Pick<WalkthroughChapter, "steps">,
  notes: ChapterNotes | null | undefined,
): ChapterNotes {
  const out: ChapterNotes = { ...(notes?.intro ? { intro: notes.intro } : {}), steps: {} };
  for (const s of chapter.steps) {
    const n = notes?.steps?.[s.id];
    if (n && n.sig === s.sig) out.steps[s.id] = n;
  }
  return out;
}

/** A book text this long is cut for the AI: the pack's text stays whole on the page. */
const INPUT_TEXT = 1200;

/** A step as the AI reads it: what the rules wrote, without ids it has no use for. */
function stepInput(s: WalkthroughStep) {
  return {
    step: s.id,
    title: s.title,
    optional: s.optional,
    ...(s.secret ? { secret: true } : {}),
    do: s.do.map((l) => l.text + (l.optional ? " (optional)" : "")),
    why: s.why,
    bring: s.bring.map((b) => `${b.count}× ${b.name} (${b.item})`),
    details: s.details.map((d) => ({
      kind: d.kind,
      from: d.source,
      text: d.text.length > INPUT_TEXT ? `${d.text.slice(0, INPUT_TEXT)}…` : d.text,
    })),
  };
}

/**
 * The next steps of a chapter with no note yet, about `maxChars` of input at most (always one), and
 * what the AI is given about them.
 */
export function nextNotesBatch(
  chapter: WalkthroughChapter,
  notes: ChapterNotes | null | undefined,
  maxChars = 12_000,
  maxSteps = 15,
) {
  const good = currentNotes(chapter, notes);
  const steps: ReturnType<typeof stepInput>[] = [];
  let size = 0;
  for (const s of chapter.steps) {
    if (good.steps[s.id]) continue;
    const input = stepInput(s);
    const n = JSON.stringify(input).length;
    if (steps.length && (steps.length >= maxSteps || size + n > maxChars)) break;
    steps.push(input);
    size += n;
  }
  if (!steps.length) return null;
  return {
    asked: steps.map((s) => s.step),
    input: {
      chapter: {
        title: chapter.title,
        ...(chapter.subtitle ? { subtitle: chapter.subtitle } : {}),
        intro: chapter.intro,
        ...(good.intro ? {} : { wantIntro: true }),
      },
      items: chapter.items,
      steps,
    },
  };
}

/** Puts newly checked notes beside the ones a chapter has; an asked step the AI skipped gets an empty note. */
export function addNotes(
  chapter: Pick<WalkthroughChapter, "steps">,
  have: ChapterNotes | null | undefined,
  asked: string[],
  fresh: ChapterNotes,
): ChapterNotes {
  const out = currentNotes(chapter, have);
  if (!out.intro && fresh.intro) out.intro = fresh.intro;
  const sig = new Map(chapter.steps.map((s) => [s.id, s.sig]));
  for (const id of asked) {
    if (!sig.has(id)) continue;
    out.steps[id] = fresh.steps[id] ?? { sig: sig.get(id)!, details: [], bring: [] };
  }
  return out;
}

/** PackText keys for walkthrough AI notes (5.13), kept under the `walkthrough.` prefix. */
export const wtKey = {
  chapterIntro: (chapterId: string) => `${WALKTHROUGH_TEXT_PREFIX}chapter.${chapterId}.intro`,
  stepWhy: (stepId: string) => `${WALKTHROUGH_TEXT_PREFIX}step.${stepId}.why`,
  stepDetail: (stepId: string, text: string) =>
    `${WALKTHROUGH_TEXT_PREFIX}step.${stepId}.detail.${fingerprint(text)}`,
};

/** Collects the active AI notes of a pack's walkthrough chapters as English PackText entries. */
export function collectWalkthroughTexts(
  rows: {
    chapter: string;
    content: Pick<WalkthroughChapter, "steps">;
    notes?: ChapterNotes | null;
  }[],
): Map<string, string> {
  const out = new Map<string, string>();
  for (const r of rows) {
    const good = currentNotes(r.content, r.notes);
    if (good.intro) out.set(wtKey.chapterIntro(r.chapter), good.intro);
    for (const [stepId, n] of Object.entries(good.steps)) {
      if (n.why) out.set(wtKey.stepWhy(stepId), n.why);
      for (const d of n.details) out.set(wtKey.stepDetail(stepId, d.text), d.text);
    }
  }
  return out;
}

const cleanLine = (texts: ReadonlyMap<string, string>, key: string, english: string): string => {
  const s = texts.get(key);
  return s ? plain(s).trim() || english : english;
};

const cleanDesc = (
  texts: ReadonlyMap<string, string>,
  key: string,
  english: string[],
): string[] => {
  const s = texts.get(key);
  if (!s) return english;
  const out = descriptionLines(s.split("\n"));
  return out.length ? out : english;
};

/** Rebuilds a QuestBook from a pack's stored content and quest nodes, for rendering in another language. */
export function bookFromPack(
  content: Pick<PackContent, "groups" | "chapters">,
  nodes: { packRef: string; title: string; criteria: QuestCriteria }[],
): QuestBook {
  const quests: Quest[] = [];
  for (const n of nodes) {
    const id = questOf(n.packRef);
    if (!id) continue;
    const { kind: _k, ...rest } = n.criteria;
    quests.push({ id, title: n.title, ...rest });
  }
  return {
    groups: content.groups,
    chapters: content.chapters.map(({ optional: _o, ...c }) => c),
    quests,
    report: {
      chapters: content.chapters.length,
      quests: quests.length,
      tasks: 0,
      rewards: 0,
      dependencies: 0,
      taskDependencies: 0,
      optional: 0,
      hidden: 0,
      untitled: 0,
      tasksByType: {},
      rewardsByType: {},
      unknownTaskTypes: [],
      unknownRewardTypes: [],
      unknownFields: {},
      unresolved: [],
      problems: [],
    },
  };
}

/** Overlays PackText translations onto a QuestBook; untranslated entries stay in English. */
export function overlayBookTexts(book: QuestBook, texts: ReadonlyMap<string, string>): QuestBook {
  if (!texts.size) return book;
  return {
    ...book,
    groups: book.groups.map((g) => ({
      ...g,
      title: cleanLine(texts, `chapter_group.${g.id}.title`, g.title),
    })),
    chapters: book.chapters.map((c) => ({
      ...c,
      title: cleanLine(texts, `chapter.${c.id}.title`, c.title),
      ...(c.subtitle
        ? { subtitle: cleanLine(texts, `chapter.${c.id}.chapter_subtitle`, c.subtitle) }
        : {}),
    })),
    quests: book.quests.map((q) => {
      const tasks = q.tasks.map((t) => ({
        ...t,
        title: cleanLine(texts, `task.${t.id}.title`, t.title),
      }));
      const title = q.titled
        ? cleanLine(texts, `quest.${q.id}.title`, q.title)
        : (tasks[0]?.title ?? cleanLine(texts, `quest.${q.id}.title`, q.title));
      return {
        ...q,
        title,
        ...(q.subtitle
          ? { subtitle: cleanLine(texts, `quest.${q.id}.quest_subtitle`, q.subtitle) }
          : {}),
        description: cleanDesc(texts, `quest.${q.id}.quest_desc`, q.description),
        tasks,
      };
    }),
  };
}

/** Fallback overlay when only stored WalkthroughChapter rows are available (without quest Nodes). */
export function overlayWalkthroughTexts(
  chapter: WalkthroughChapter,
  texts: ReadonlyMap<string, string>,
): WalkthroughChapter {
  if (!texts.size) return chapter;
  return {
    ...chapter,
    title: cleanLine(texts, `chapter.${chapter.id}.title`, chapter.title),
    ...(chapter.subtitle
      ? { subtitle: cleanLine(texts, `chapter.${chapter.id}.chapter_subtitle`, chapter.subtitle) }
      : {}),
    ...(chapter.groupTitle && chapter.group
      ? { groupTitle: cleanLine(texts, `chapter_group.${chapter.group}.title`, chapter.groupTitle) }
      : {}),
    steps: chapter.steps.map((s) => ({
      ...s,
      title:
        s.quests.length === 1 ? cleanLine(texts, `quest.${s.quests[0]}.title`, s.title) : s.title,
      details: s.details.map((d) =>
        d.source === "book" && d.quest
          ? { ...d, text: cleanDesc(texts, `quest.${d.quest}.quest_desc`, [d.text]).join("\n") }
          : d,
      ),
    })),
  };
}

/**
 * The chapter with the AI's notes added after the rules' own, marked as the AI's. When rendering in
 * another language, pass the English chapter in `opts.english` (notes match its `sig`) and the
 * language's PackText map in `opts.texts`.
 */
export function withNotes(
  chapter: WalkthroughChapter,
  notes: ChapterNotes | null | undefined,
  opts: { english?: Pick<WalkthroughChapter, "steps">; texts?: ReadonlyMap<string, string> } = {},
): WalkthroughChapter {
  const good = currentNotes(opts.english ?? chapter, notes);
  const t = opts.texts;
  const tr = (key: string, en: string) => (t?.size ? cleanLine(t, key, en) : en);
  return {
    ...chapter,
    details: good.intro
      ? [
          ...chapter.details,
          { kind: "tip", text: tr(wtKey.chapterIntro(chapter.id), good.intro), source: "ai" },
        ]
      : chapter.details,
    steps: chapter.steps.map((s) => {
      const n = good.steps[s.id];
      if (!n) return s;
      return {
        ...s,
        why: n.why ? [...s.why, tr(wtKey.stepWhy(s.id), n.why)] : s.why,
        bring: [
          ...s.bring,
          ...n.bring.map((b) => ({
            item: b.item,
            name: humanize(b.item),
            count: b.count,
            source: "ai" as const,
          })),
        ],
        details: [
          ...s.details,
          ...n.details.map((d) => ({
            ...d,
            text: tr(wtKey.stepDetail(s.id, d.text), d.text),
            source: "ai" as const,
          })),
        ],
      };
    }),
  };
}

/** One short walkthrough tip for Minecraft chat (`/ql next`), or null when the step has nothing extra. */
export function stepChatTip(
  step: Pick<WalkthroughStep, "details" | "why">,
  maxChars = 180,
): string | null {
  const pick =
    step.details.find((d) => d.source === "ai")?.text ??
    step.details.find(
      (d) => d.source === "rules" && (d.kind === "warning" || d.kind === "checkpoint"),
    )?.text ??
    step.details
      .find((d) => d.source === "book")
      ?.text.split("\n")
      .find((l) => l.trim()) ??
    step.details.find((d) => d.source === "rules")?.text ??
    step.why[0];
  if (!pick) return null;
  const flat = pick.replace(/\s+/g, " ").trim();
  if (!flat) return null;
  if (flat.length <= maxChars) return flat;
  const cut = flat.slice(0, maxChars - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > maxChars * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

// --- As text ---------------------------------------------------------------------------------------

/** The walkthrough as Markdown, for reading it through before the page exists (5.7). */
export function walkthroughMarkdown(w: Walkthrough): string[] {
  const label: Record<DetailKind, string> = {
    tip: "Tip",
    warning: "Warning",
    checkpoint: "Checkpoint",
  };
  const lines = [
    `# Walkthrough${w.packVersion ? ` (pack ${w.packVersion})` : ""}`,
    "",
    `${plural(w.counts.chapters, "chapter")}, ${plural(w.counts.steps, "step")}, ${plural(w.counts.quests, "quest")}.`,
    "",
  ];
  for (const c of w.chapters) {
    lines.push(`## ${c.position + 1}. ${c.title}${c.groupTitle ? ` (${c.groupTitle})` : ""}`, "");
    if (c.subtitle) lines.push(`_${c.subtitle}_`, "");
    lines.push(c.intro, "");
    for (const d of c.details) lines.push(`> ${label[d.kind]}: ${d.text}`, "");
    c.steps.forEach((s, i) => {
      const mark = s.secret ? " (optional, secret)" : s.optional ? " (optional)" : "";
      lines.push(
        `### ${c.position + 1}.${i + 1} ${s.title}${mark}`,
        "",
        `Quests: ${s.quests.join(", ")}. About ${duration(s.minutes)}.`,
        "",
      );
      for (const l of s.do) lines.push(`- ${l.text}${l.optional ? " (optional)" : ""}`);
      lines.push("", `Why: ${s.why.join(" ")}`, "");
      if (s.bring.length)
        lines.push(
          `Bring: ${s.bring.map((b) => `${b.count.toLocaleString("en-US")}× ${b.name}`).join(", ")}.`,
          "",
        );
      for (const d of s.details)
        lines.push(
          `> ${label[d.kind]}${d.source === "ai" ? " (AI)" : ""}: ${d.text.replace(/\n/g, "\n> ")}`,
          "",
        );
    });
  }
  return lines;
}
