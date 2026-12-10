// The builds and automation library (5.8): the constructions a pack needs and the machines worth building
// (farms, processing, auto-crafting, storage, power), each with what to place, what else to gather, its
// build steps, and the walkthrough step where it pays off.
//
// Where they come from (owner's choice): the runner's `builds` job drafts them a chapter at a time;
// `checkBuilds` keeps only what passes (known kinds, plain short text, real walkthrough steps, item ids
// the pack's files name); the owner accepts or turns down each one on /atmons/builds; the runner then
// adds the accepted ones to the shared library, with what the machines cost from the pack's recipe files
// (`enrichBuild`). Pure: no database, no files.
import { humanize } from "./book";
import type { Ingredient, ItemRecipe } from "./items";
import { textProblem, type WalkthroughChapter } from "./walkthrough";

export const BUILD_KINDS = [
  "farm",
  "processing",
  "autocrafting",
  "storage",
  "power",
  "other",
] as const;
export type BuildKind = (typeof BUILD_KINDS)[number];

export const BUILD_LIMITS = {
  perChapter: 4,
  title: [4, 80] as const,
  summary: 400,
  machines: 12,
  materials: 16,
  steps: [2, 12] as const,
  stepText: 300,
  machineCount: 256,
  materialCount: 100_000,
  key: 60,
};

/** A build as the AI drafts it, once checked. */
export type BuildDraft = {
  /** Stable within a pack, lower-case words joined by dashes: "mekanism-ore-doubling". */
  key: string;
  title: string;
  kind: BuildKind;
  /** What it does and why it is worth it. */
  summary: string;
  /** The walkthrough chapter and step where it pays off. */
  chapter: string;
  step: string;
  /** What to place: machines and their blocks. */
  machines: { item: string; count: number }[];
  /** What else to gather: cables, pipes, plain blocks, upgrades. */
  materials: { item: string; count: number }[];
  /** The build steps, in order. */
  steps: string[];
};

/** An ingredient with its name, as the page shows it. */
export type NamedIngredient = { item?: string; tag?: string; name: string; count: number };

export type BuildPart = {
  item: string;
  name: string;
  count: number;
  /** One recipe for it from the pack's files, when there is one. */
  recipe?: {
    type: string;
    makes: number;
    ingredients: NamedIngredient[];
    /** As the server loads it (Questline Link's export, 5.9), not read from the pack's files. */
    exported?: boolean;
  };
  /** The pack's scripts name it: its recipe may differ in game. */
  scripted?: boolean;
};

export type BuildOrigin = "ai" | "questline";

/** A build in the library: the accepted draft with names and costs from the pack's files. */
export type Build = Omit<BuildDraft, "machines" | "materials"> & {
  machines: BuildPart[];
  materials: BuildPart[];
  /** What the machines cost, one recipe down, added up; machines with no recipe are left out. */
  cost: NamedIngredient[];
  /** Machines with no recipe in the files, and ones whose recipe the pack's scripts may change. */
  costGaps: { noRecipe: string[]; scripted: string[] };
  /**
   * "ai": the AI's draft, checked, then accepted by the owner. "questline": a classic Questline wrote
   * into the library itself (5.11.2, library/classics.ts).
   */
  source: BuildOrigin;
  /** When the owner accepted it (ISO). */
  accepted?: string;
};

const KEY = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const ITEM_ID = /^[a-z0-9_.-]+:[a-z0-9_./-]+$/;

/** What the checker needs to know of the pack: whether an item id is one of its own. */
export type BuildContext = {
  chapter: Pick<WalkthroughChapter, "id" | "steps" | "items">;
  /** True for an item the pack's files name (its mods' items, recipes and the quest book). */
  known: (item: string) => boolean;
  /** Keys already taken: in the library or waiting for review. */
  taken: Set<string>;
};

function titleProblem(t: string): string | null {
  const s = t.trim();
  if (s.length < BUILD_LIMITS.title[0]) return "too short";
  if (s.length > BUILD_LIMITS.title[1]) return "too long";
  if (s.includes("\n")) return "more than one line";
  if (/https?:\/\/|www\.|\]\(/i.test(s)) return "a link";
  if (/§|(?<!\\)&[0-9a-fk-or]|[{}<>]/i.test(s)) return "formatting codes or markup";
  return null;
}

function itemList(
  raw: unknown,
  ctx: BuildContext,
  max: number,
  maxCount: number,
  what: string,
  problems: string[],
): { item: string; count: number }[] {
  const out = new Map<string, number>();
  for (const x of Array.isArray(raw) ? raw : []) {
    const { item, count } = (x ?? {}) as { item?: unknown; count?: unknown };
    if (typeof item !== "string" || !ITEM_ID.test(item)) {
      problems.push(`${what}: ${String(item)} is not an item id`);
      continue;
    }
    if (!ctx.known(item)) {
      problems.push(`${what}: ${item} is not in the pack`);
      continue;
    }
    if (typeof count !== "number" || !Number.isInteger(count) || count < 1 || count > maxCount) {
      problems.push(`${what}: count ${String(count)} for ${item}`);
      continue;
    }
    out.set(item, (out.get(item) ?? 0) + count);
  }
  if (out.size > max) problems.push(`${what}: more than ${max}`);
  return [...out].map(([item, count]) => ({ item, count }));
}

/**
 * The AI's drafts for one chapter, checked. A draft is kept whole or turned down whole: a known kind, a
 * free key, plain short text with no links or markup, a step of this chapter, machines and materials the
 * pack has (at least one of them named by the chapter's quests, so the build belongs to the chapter),
 * and two to twelve build steps. Returns the drafts kept and why the rest were turned down.
 */
export function checkBuilds(
  ctx: BuildContext,
  given: unknown,
): { builds: BuildDraft[]; rejected: string[] } {
  const rejected: string[] = [];
  const builds: BuildDraft[] = [];
  const steps = new Set(ctx.chapter.steps.map((s) => s.id));
  const chapterItems = new Set(ctx.chapter.items);
  const keys = new Set(ctx.taken);
  const list = (given as { builds?: unknown } | null)?.builds;
  for (const raw of Array.isArray(list) ? list : []) {
    const b = (raw ?? {}) as Record<string, unknown>;
    const key = typeof b.key === "string" ? b.key.trim() : "";
    const name = key || "?";
    const problems: string[] = [];
    if (!KEY.test(key) || key.length > BUILD_LIMITS.key)
      problems.push("key: lower-case words joined by dashes");
    else if (keys.has(key)) problems.push("key: already in the library or waiting");
    const title = typeof b.title === "string" ? b.title.trim() : "";
    const tp = titleProblem(title);
    if (tp) problems.push(`title: ${tp}`);
    const kind = b.kind as BuildKind;
    if (!BUILD_KINDS.includes(kind)) problems.push(`kind ${String(b.kind)}`);
    const summary = typeof b.summary === "string" ? b.summary.trim() : "";
    const sp = textProblem(summary, BUILD_LIMITS.summary);
    if (sp) problems.push(`summary: ${sp}`);
    const step = typeof b.step === "string" ? b.step : "";
    if (!steps.has(step)) problems.push(`step ${step || "?"} is not in this chapter`);
    const machines = itemList(
      b.machines,
      ctx,
      BUILD_LIMITS.machines,
      BUILD_LIMITS.machineCount,
      "machines",
      problems,
    );
    const materials = itemList(
      b.materials,
      ctx,
      BUILD_LIMITS.materials,
      BUILD_LIMITS.materialCount,
      "materials",
      problems,
    );
    if (!machines.length) problems.push("machines: none");
    else if (![...machines, ...materials].some((m) => chapterItems.has(m.item)))
      problems.push("no machine or material of this chapter's quests");
    const lines = (Array.isArray(b.steps) ? b.steps : []).filter(
      (s): s is string => typeof s === "string" && s.trim().length > 0,
    );
    if (lines.length < BUILD_LIMITS.steps[0] || lines.length > BUILD_LIMITS.steps[1])
      problems.push(
        `steps: ${lines.length}, not ${BUILD_LIMITS.steps[0]} to ${BUILD_LIMITS.steps[1]}`,
      );
    lines.forEach((l, i) => {
      const p = textProblem(l, BUILD_LIMITS.stepText);
      if (p) problems.push(`step line ${i + 1}: ${p}`);
    });
    if (!problems.length && builds.length >= BUILD_LIMITS.perChapter)
      problems.push(`more than ${BUILD_LIMITS.perChapter} for one chapter`);
    if (problems.length) {
      rejected.push(`${name}: ${problems.join("; ")}`);
      continue;
    }
    keys.add(key);
    builds.push({
      key,
      title,
      kind,
      summary,
      chapter: ctx.chapter.id,
      step,
      machines,
      materials,
      steps: lines.map((l) => l.trim()),
    });
  }
  return { builds, rejected };
}

/** What the AI reads about a chapter: its steps in short, the items its quests name, the library so far. */
export function buildsInput(
  chapter: WalkthroughChapter,
  name: (item: string) => string,
  library: { key: string; title: string; kind: BuildKind }[],
) {
  return {
    chapter: {
      id: chapter.id,
      title: chapter.title,
      ...(chapter.subtitle ? { subtitle: chapter.subtitle } : {}),
      intro: chapter.intro,
    },
    steps: chapter.steps.map((s) => ({
      step: s.id,
      title: s.title,
      do: s.do.slice(0, 6).map((l) => l.text),
      ...(s.bring.length ? { bring: s.bring.slice(0, 6).map((b) => `${b.count}× ${b.name}`) } : {}),
    })),
    items: chapter.items.map((id) => `${id} (${name(id)})`),
    library: library.map((b) => `${b.key}: ${b.title} (${b.kind})`),
  };
}

/** What the library needs to know of an item: its name, a recipe, and whether the scripts name it. */
export type ItemFacts = { name?: string; recipe?: ItemRecipe; scripted?: boolean };

const named = (i: Ingredient, facts: (id: string) => ItemFacts | undefined): NamedIngredient =>
  i.item
    ? { item: i.item, name: facts(i.item)?.name ?? humanize(i.item), count: i.count }
    : { tag: i.tag, name: tagLabel(i.tag ?? ""), count: i.count };

/** A tag shown to a player: "c:ingots/iron" reads "Any iron ingots". */
export function tagLabel(tag: string): string {
  const path = tag.split(":")[1] ?? tag;
  return `Any ${path.split("/").reverse().join(" ").replace(/_/g, " ")}`;
}

/** The accepted draft, with names, each part's recipe from the pack's files and what the machines cost. */
export function enrichBuild(
  draft: BuildDraft,
  facts: (id: string) => ItemFacts | undefined,
  accepted?: Date,
  origin: BuildOrigin = "ai",
): Build {
  const part = (p: { item: string; count: number }): BuildPart => {
    const f = facts(p.item);
    return {
      item: p.item,
      name: f?.name ?? humanize(p.item),
      count: p.count,
      ...(f?.recipe
        ? {
            recipe: {
              type: f.recipe.type,
              makes: f.recipe.count,
              ingredients: f.recipe.ingredients.map((i) => named(i, facts)),
              ...(f.recipe.source === "export" ? { exported: true } : {}),
            },
          }
        : {}),
      // A recipe from the server's export already has the pack's script changes in it.
      ...(f?.scripted && f.recipe?.source !== "export" ? { scripted: true } : {}),
    };
  };
  const machines = draft.machines.map(part);
  const materials = draft.materials.map(part);
  const cost = new Map<string, NamedIngredient>();
  for (const m of machines) {
    if (!m.recipe) continue;
    const times = Math.ceil(m.count / Math.max(1, m.recipe.makes));
    for (const i of m.recipe.ingredients) {
      const k = i.item ? `i:${i.item}` : `t:${i.tag}`;
      const have = cost.get(k);
      if (have) have.count += i.count * times;
      else cost.set(k, { ...i, count: i.count * times });
    }
  }
  return {
    ...draft,
    machines,
    materials,
    cost: [...cost.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
    costGaps: {
      noRecipe: machines.filter((m) => !m.recipe).map((m) => m.name),
      scripted: machines.filter((m) => m.scripted).map((m) => m.name),
    },
    source: origin,
    ...(accepted ? { accepted: accepted.toISOString() } : {}),
  };
}

// --- Proposals ------------------------------------------------------------------------------------

/** `Proposal.ops.kind` of a builds proposal: the drafts of one chapter, waiting for the owner. */
export const BUILDS_PROPOSAL = "builds";

/** What a builds proposal holds; the decision and the publishing are added as they happen. */
export type BuildsOps = {
  kind: typeof BUILDS_PROPOSAL;
  packId: string;
  chapter: string;
  chapterTitle: string;
  builds: BuildDraft[];
  /** Drafts the checker turned down, and why: shown to the owner, never kept. */
  rejected: string[];
  /** The owner's answer: the keys accepted (none when the whole proposal was turned down). */
  decision?: { accepted: string[]; reason?: string };
  /** Set by the runner once the accepted builds are in the library. */
  published?: { written: string[]; skipped: string[]; at: string };
};

/** The proposal's ops when it is a builds proposal, else null. */
export function asBuildsOps(v: unknown): BuildsOps | null {
  const o = v as Partial<BuildsOps> | null;
  return o &&
    typeof o === "object" &&
    o.kind === BUILDS_PROPOSAL &&
    typeof o.packId === "string" &&
    typeof o.chapter === "string" &&
    Array.isArray(o.builds)
    ? ({ rejected: [], chapterTitle: o.chapter, ...o } as BuildsOps)
    : null;
}

/** Builds by the walkthrough step where they pay off, for the walkthrough page. */
export function buildsByStep<T extends { step: string }>(builds: T[]): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const b of builds) {
    const list = out.get(b.step);
    if (list) list.push(b);
    else out.set(b.step, [b]);
  }
  return out;
}
