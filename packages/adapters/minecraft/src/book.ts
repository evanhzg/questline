// An FTB Quests quest book (config/ftbquests/quests) read into plain data: chapter groups, chapters,
// quests with their tasks, rewards and dependencies. Pure: it takes the files' text, so it runs the
// same in tests, in the import script and on any pack. Names come from the language file
// (lang/en_us.snbt) when the pack keeps them there, as All the Mons does, else from the quest file.
import { isCompound, parseSnbtCompound, type Snbt, type SnbtCompound } from "./snbt";

export type QuestBookFiles = {
  /** chapters/<file>.snbt, by file name without the extension. */
  chapters: { file: string; text: string }[];
  chapterGroups?: string;
  /** The English language file, merged when the pack splits it in several. */
  lang?: string[];
};

export type TaskType =
  | "item"
  | "checkmark"
  | "kill"
  | "dimension"
  | "advancement"
  | "structure"
  | "biome"
  | "observation"
  | "stat"
  | "location"
  | "forge_energy"
  | "fluid"
  | "xp"
  | "custom"
  | "gamestage";

/** Task types FTB Quests and its usual add-ons define. Others are kept, and counted as unknown. */
export const TASK_TYPES: readonly TaskType[] = [
  "item",
  "checkmark",
  "kill",
  "dimension",
  "advancement",
  "structure",
  "biome",
  "observation",
  "stat",
  "location",
  "forge_energy",
  "fluid",
  "xp",
  "custom",
  "gamestage",
];

export type QuestTask = {
  id: string;
  /** One of TASK_TYPES, or the pack's own type. */
  type: string;
  /** The pack's title, or one made from the task: "16× Oak Log". */
  title: string;
  /** What the task is about: an item, entity, dimension, advancement, structure, biome or stat id. */
  target?: string;
  /** How many: items to hand in, kills, a stat value, XP, energy or fluid. */
  count?: number;
  optional?: boolean;
  /** Fields of a type this reader does not know, kept as they are. */
  data?: Record<string, unknown>;
};

export type QuestReward = {
  id: string;
  type: string;
  title?: string;
  item?: string;
  count?: number;
  /** xp: points; xp_levels: levels. */
  xp?: number;
  levels?: number;
  /** random, loot and choice rewards draw from a reward table. */
  table?: string;
  tableTitle?: string;
};

export type DependencyRule = "all_completed" | "one_completed" | "all_started" | "one_started";

export type Quest = {
  id: string;
  chapter: string;
  title: string;
  /** False when the pack gives the quest no name and the first task's stands in, as in game. */
  titled: boolean;
  subtitle?: string;
  /** Plain text, a line each; an empty line between paragraphs. */
  description: string[];
  x: number;
  y: number;
  optional: boolean;
  /** invisible: hidden until done; the others: hidden until the dependencies are seen or done. */
  hidden?: "invisible" | "until-deps-visible" | "until-deps-complete";
  /** Quest ids, each once. */
  dependencies: string[];
  /** Dependencies on a single task of another quest: that quest is in `dependencies`. */
  taskDependencies?: string[];
  requirement: DependencyRule;
  /** At least this many dependencies, when the pack sets a number. */
  minRequired?: number;
  repeatable?: boolean;
  sequentialTasks?: boolean;
  icon?: string;
  tasks: QuestTask[];
  rewards: QuestReward[];
};

export type Chapter = {
  id: string;
  file: string;
  title: string;
  subtitle?: string;
  /** The group's id; "" when the chapter is in no group (shown first, as in game). */
  group: string;
  order: number;
  icon?: string;
  /** Its quests, each after the ones it depends on. */
  quests: string[];
  /** Quests of other chapters also placed in this one. */
  links: string[];
};

export type ChapterGroup = { id: string; title: string };

export type BookReport = {
  chapters: number;
  quests: number;
  tasks: number;
  tasksByType: Record<string, number>;
  rewards: number;
  rewardsByType: Record<string, number>;
  /** Dependency links between quests, as written. */
  dependencies: number;
  /** Of those, links to a task of another quest. */
  taskDependencies: number;
  optional: number;
  hidden: number;
  /** Quests whose name is their first task's. */
  untitled: number;
  unknownTaskTypes: string[];
  unknownRewardTypes: string[];
  /** Dependencies naming no quest in the book: "quest -> id". */
  unresolved: string[];
  /** Fields this reader does not know, as "quest.field", with how often. */
  unknownFields: Record<string, number>;
  /** Anything else worth a look: duplicate ids, cycles, files that would not parse. */
  problems: string[];
};

export type QuestBook = {
  groups: ChapterGroup[];
  /** In the game's order: ungrouped chapters, then each group's, by order_index. */
  chapters: Chapter[];
  quests: Quest[];
  report: BookReport;
};

export const REWARD_TYPES = [
  "item",
  "xp",
  "xp_levels",
  "random",
  "loot",
  "choice",
  "all_table",
  "command",
  "toast",
  "advancement",
  "custom",
  "stage",
  "gamestage",
] as const;

/** Fields read, or known and left out on purpose (layout, display), per object. */
const KNOWN_FIELDS = {
  chapter: new Set([
    "id",
    "filename",
    "group",
    "order_index",
    "title",
    "subtitle",
    "icon",
    "quests",
    "quest_links",
    "images",
    "default_hide_dependency_lines",
    "default_quest_shape",
    "default_min_width",
    "default_repeatable_quest",
    "progression_mode",
    "autofocus_id",
    "disable_toast",
    "always_invisible",
    "hide_quest_details_until_startable",
    "hide_quest_until_deps_visible",
    "consume_items",
    "require_sequential_tasks",
  ]),
  quest: new Set([
    "id",
    "title",
    "subtitle",
    "description",
    "x",
    "y",
    "tasks",
    "rewards",
    "dependencies",
    "dependency_requirement",
    "min_required_dependencies",
    "optional",
    "invisible",
    "invisible_until_tasks",
    "hide_until_deps_visible",
    "hide_until_deps_complete",
    "hide_details_until_startable",
    "hide_text_until_complete",
    "can_repeat",
    "require_sequential_tasks",
    "icon",
    "icon_scale",
    "shape",
    "size",
    "min_width",
    "hide_dependency_lines",
    "hide_dependent_lines",
    "hide_lock_icon",
    "progression_mode",
    "disable_toast",
    "disable_jei",
    "disable_recipe_mod",
    "guide_page",
    "ignore_reward_blocking",
    "exclude_from_claim_all",
  ]),
  task: new Set([
    "id",
    "type",
    "title",
    "icon",
    "optional_task",
    "disable_toast",
    "item",
    "count",
    "match_components",
    "consume_items",
    "only_from_crafting",
    "task_screen_only",
    "weak_nbt_match",
    "ignore_nbt",
    "entity",
    "entity_type_tag",
    "custom_name",
    "value",
    "advancement",
    "criterion",
    "dimension",
    "structure",
    "biome",
    "observation_type",
    "observe_type",
    "timer",
    "to_observe",
    "stat",
    "position",
    "size",
    "ignore_dimension",
    "max_input",
    "fluid",
    "amount",
    "points",
    "stage",
    "team_stage",
    "max_progress",
  ]),
  reward: new Set([
    "id",
    "type",
    "title",
    "icon",
    "item",
    "count",
    "random_bonus",
    "xp",
    "xp_levels",
    "table_id",
    "exclude_from_claim_all",
    "only_one",
    "auto",
    "description",
    "command",
    "elevate_perms",
    "silent",
    "player_command",
    "team_reward",
    "disable_blocking",
  ]),
};

// --- Small readers over SNBT values --------------------------------------------------------------

const asList = (v: Snbt | undefined): Snbt[] => (Array.isArray(v) ? v : []);
const asCompound = (v: Snbt | undefined): SnbtCompound | undefined =>
  isCompound(v) ? v : undefined;
const asNumber = (v: Snbt | undefined): number | undefined =>
  typeof v === "number" ? v : typeof v === "bigint" ? Number(v) : undefined;
const asString = (v: Snbt | undefined): string | undefined =>
  typeof v === "string" ? v : undefined;
/** true, or 1b as older files write it. */
const asBool = (v: Snbt | undefined): boolean => v === true || v === 1;

/**
 * An object id as FTB Quests shows it: 16 hex digits, upper case. Newer files write the hex as a
 * string; older ones wrote a (signed) long.
 */
export function objectId(v: Snbt | undefined): string | undefined {
  if (typeof v === "string") {
    const t = v.trim();
    return /^[0-9A-Fa-f]{1,16}$/.test(t) ? t.toUpperCase().padStart(16, "0") : undefined;
  }
  if ((typeof v === "number" && Number.isInteger(v)) || typeof v === "bigint") {
    return BigInt.asUintN(64, BigInt(v)).toString(16).toUpperCase().padStart(16, "0");
  }
  return undefined;
}

/** An item from an icon or task: {id: "..."}, or a bare "mod:item" string in older files. */
function itemOf(v: Snbt | undefined): { id: string; count: number; filter?: string } | undefined {
  if (typeof v === "string") return { id: v.split("{")[0]!.trim(), count: 1 };
  const c = asCompound(v);
  const id = asString(c?.id) ?? asString(c?.item);
  if (!c || !id) return undefined;
  const components = asCompound(c.components) ?? asCompound(asCompound(c.tag)?.components);
  const filter = asString(components?.["ftbfiltersystem:filter"]);
  return { id, count: asNumber(c.count) ?? asNumber(c.Count) ?? 1, ...(filter ? { filter } : {}) };
}

// --- Text -------------------------------------------------------------------------------------

/** "minecraft:oak_log" -> "Oak Log"; "allthemodium:ores/raw" -> "Raw". */
export function humanize(id: string): string {
  const path = id.replace(/^#/, "").split(":").pop()!.split("/").pop()!;
  return path
    .split(/[_\s]+/)
    .filter(Boolean)
    .map((w) => w[0]!.toUpperCase() + w.slice(1))
    .join(" ");
}

/** A filter of FTB Filter System as words: "or(item_tag(c:ingots/iron))" -> "Iron (tag)". */
function filterName(filter: string): string {
  const names = [...filter.matchAll(/(item_tag|item|mod|block_tag)\(([^()]+)\)/g)].map(
    ([, kind, arg]) =>
      kind === "mod"
        ? `anything from ${arg}`
        : `${humanize(arg!)}${kind!.endsWith("tag") ? " (tag)" : ""}`,
  );
  return names.length ? [...new Set(names)].join(" or ") : "Filtered items";
}

/** Strips Minecraft's colour and style codes (&6, &l, §r) and turns written "\n" into new lines. */
export function plain(text: string): string {
  return text
    .replace(/\\n/g, "\n")
    .replace(/§[0-9a-fk-orA-FK-OR]/g, "")
    .replace(/(?<!\\)&[0-9a-fk-or]/g, "")
    .replace(/\\&/g, "&")
    .replace(/[ \t]+$/gm, "");
}

/** The text of a JSON text component, with the address of a link after it. */
function componentText(v: unknown): string {
  if (typeof v === "string") return v;
  if (Array.isArray(v)) return v.map(componentText).join("");
  if (!v || typeof v !== "object") return "";
  const o = v as Record<string, unknown>;
  let s = typeof o.text === "string" ? o.text : typeof o.translate === "string" ? o.translate : "";
  if (Array.isArray(o.extra)) s += o.extra.map(componentText).join("");
  const click = o.clickEvent as { action?: string; value?: string } | undefined;
  if (click?.action === "open_url" && click.value) s = `${s.trim()} (${click.value})`;
  return s;
}

/** A quest description as lines of plain text: pictures left out, page breaks as blank lines. */
export function descriptionLines(raw: Snbt | undefined): string[] {
  const lines = Array.isArray(raw) ? raw : typeof raw === "string" ? [raw] : [];
  const out: string[] = [];
  for (const item of lines) {
    if (typeof item !== "string") continue;
    const t = item.trim();
    if (/^\{image:[^}]*\}$/.test(t)) continue;
    let text = t === "{@pagebreak}" ? "" : item;
    if (/^[[{]\s*"/.test(t)) {
      try {
        text = componentText(JSON.parse(t));
      } catch {
        // Not JSON after all: keep the line as written.
      }
    }
    for (const line of plain(text).split("\n")) {
      if (line.trim() === "" && (out.length === 0 || out[out.length - 1] === "")) continue;
      out.push(line);
    }
  }
  while (out.length && out[out.length - 1] === "") out.pop();
  return out;
}

const firstLine = (v: Snbt | undefined): string | undefined => {
  const s = Array.isArray(v) ? v.filter((x) => typeof x === "string").join(" ") : asString(v);
  const t = s === undefined ? undefined : plain(s).trim();
  return t ? t : undefined;
};

// --- Language file ----------------------------------------------------------------------------

export type Lang = Map<string, Snbt>;

/** The language entries, keyed "quest.<ID>.title". Later files win, as FTB Quests merges them. */
export function readLang(texts: string[] = []): Lang {
  const lang: Lang = new Map();
  for (const text of texts) {
    for (const [k, v] of Object.entries(parseSnbtCompound(text))) lang.set(k, v);
  }
  return lang;
}

// --- Tasks and rewards ------------------------------------------------------------------------

const count = (n: number) => (n === 1 ? "" : `${n.toLocaleString("en-US")}× `);

function readTask(t: SnbtCompound, lang: Lang): QuestTask | undefined {
  const id = objectId(t.id);
  if (!id) return undefined;
  const type = (asString(t.type) ?? "unknown").replace(/^ftbquests:/, "");
  const task: QuestTask = { id, type, title: "" };
  let made = humanize(type);
  switch (type) {
    case "item": {
      const item = itemOf(t.item);
      const n = asNumber(t.count) ?? 1;
      task.count = n;
      if (item) {
        task.target = item.filter ?? item.id;
        made = `${count(n)}${item.filter ? filterName(item.filter) : humanize(item.id)}`;
      }
      break;
    }
    case "checkmark":
      made = "Check this off";
      break;
    case "kill": {
      const entity = asString(t.entity) ?? asString(t.entity_type_tag);
      task.count = asNumber(t.value) ?? 100;
      if (entity) task.target = entity;
      made = `Kill ${count(task.count)}${entity ? humanize(entity) : "mobs"}`;
      break;
    }
    case "dimension":
    case "biome":
    case "structure": {
      const where = asString(t[type]);
      if (where) task.target = where;
      made = `${type === "structure" ? "Find" : "Visit"} ${where ? humanize(where) : type}`;
      break;
    }
    case "advancement": {
      const adv = asString(t.advancement);
      if (adv) task.target = adv;
      made = `Advancement: ${adv ? humanize(adv) : "?"}`;
      break;
    }
    case "observation": {
      const what = asString(t.to_observe);
      if (what) task.target = what;
      made = `Look at ${what ? humanize(what) : "something"}`;
      break;
    }
    case "stat": {
      const stat = asString(t.stat);
      if (stat) task.target = stat;
      task.count = asNumber(t.value) ?? 1;
      made = `${stat ? humanize(stat) : "Stat"}: ${task.count.toLocaleString("en-US")}`;
      break;
    }
    case "location":
      made = "Reach a place";
      if (asString(t.dimension)) task.target = asString(t.dimension);
      break;
    case "forge_energy":
      task.count = asNumber(t.value) ?? 1;
      made = `Store ${task.count.toLocaleString("en-US")} FE`;
      break;
    case "fluid": {
      const fluid = asString(t.fluid) ?? asString(asCompound(t.fluid)?.id);
      if (fluid) task.target = fluid;
      task.count = asNumber(t.amount) ?? 1000;
      made = `${task.count.toLocaleString("en-US")} mB ${fluid ? humanize(fluid) : "fluid"}`;
      break;
    }
    case "xp":
      task.count = asNumber(t.value) ?? 1;
      made = `Gain ${task.count} ${asBool(t.points) ? "XP points" : "levels"}`;
      break;
    case "gamestage":
      task.target = asString(t.stage);
      made = `Stage: ${task.target ?? "?"}`;
      break;
    case "custom":
      made = "Special task";
      break;
    default: {
      // A type this reader does not know: keep its fields, without the ones every task has.
      const { id: _id, type: _type, title: _title, ...rest } = t;
      task.data = toJson(rest) as Record<string, unknown>;
    }
  }
  if (asBool(t.optional_task)) task.optional = true;
  task.title = firstLine(lang.get(`task.${id}.title`)) ?? firstLine(t.title) ?? made;
  return task;
}

function readReward(r: SnbtCompound, lang: Lang): QuestReward | undefined {
  const id = objectId(r.id);
  if (!id) return undefined;
  const type = (asString(r.type) ?? "unknown").replace(/^ftbquests:/, "");
  const reward: QuestReward = { id, type };
  const title = firstLine(lang.get(`reward.${id}.title`)) ?? firstLine(r.title);
  if (title) reward.title = title;
  if (type === "item") {
    const item = itemOf(r.item);
    if (item) reward.item = item.id;
    reward.count = (asNumber(r.count) ?? 1) * (item?.count ?? 1);
  } else if (type === "xp") reward.xp = asNumber(r.xp) ?? 100;
  else if (type === "xp_levels") reward.levels = asNumber(r.xp_levels) ?? 5;
  const table = objectId(r.table_id);
  if (table) {
    reward.table = table;
    const name = firstLine(lang.get(`reward_table.${table}.title`));
    if (name) reward.tableTitle = name;
  }
  return reward;
}

/** SNBT values as JSON: bigints become strings of digits. */
function toJson(v: Snbt): unknown {
  if (typeof v === "bigint") return v.toString();
  if (Array.isArray(v)) return v.map(toJson);
  if (isCompound(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, toJson(x)]));
  return v;
}

// --- The book ---------------------------------------------------------------------------------

const RULES: DependencyRule[] = ["all_completed", "one_completed", "all_started", "one_started"];

export function parseQuestBook(files: QuestBookFiles): QuestBook {
  const lang = readLang(files.lang);
  const report: BookReport = {
    chapters: 0,
    quests: 0,
    tasks: 0,
    tasksByType: {},
    rewards: 0,
    rewardsByType: {},
    dependencies: 0,
    taskDependencies: 0,
    optional: 0,
    hidden: 0,
    untitled: 0,
    unknownTaskTypes: [],
    unknownRewardTypes: [],
    unresolved: [],
    unknownFields: {},
    problems: [],
  };
  const unknown = (kind: keyof typeof KNOWN_FIELDS, o: SnbtCompound) => {
    for (const k of Object.keys(o)) {
      if (KNOWN_FIELDS[kind].has(k)) continue;
      const key = `${kind}.${k}`;
      report.unknownFields[key] = (report.unknownFields[key] ?? 0) + 1;
    }
  };
  const bump = (m: Record<string, number>, k: string) => (m[k] = (m[k] ?? 0) + 1);

  const groupTitle = (id: string) =>
    firstLine(lang.get(`chapter_group.${id}.title`)) ?? `Group ${id}`;
  const groups: ChapterGroup[] = [];
  if (files.chapterGroups) {
    const root = parseSnbtCompound(files.chapterGroups);
    for (const g of asList(root.chapter_groups)) {
      const c = asCompound(g);
      const id = objectId(c?.id);
      if (!id) continue;
      groups.push({
        id,
        title:
          firstLine(lang.get(`chapter_group.${id}.title`)) ?? firstLine(c?.title) ?? groupTitle(id),
      });
    }
  }

  const chapters: Chapter[] = [];
  const quests: Quest[] = [];
  const seen = new Set<string>();
  for (const { file, text } of [...files.chapters].sort((a, b) => a.file.localeCompare(b.file))) {
    let root: SnbtCompound;
    try {
      root = parseSnbtCompound(text);
    } catch (e) {
      report.problems.push(`${file}: ${(e as Error).message}`);
      continue;
    }
    unknown("chapter", root);
    const id = objectId(root.id);
    if (!id) {
      report.problems.push(`${file}: no chapter id`);
      continue;
    }
    if (seen.has(id)) report.problems.push(`${file}: chapter id ${id} used twice`);
    seen.add(id);
    const group = objectId(root.group) ?? "";
    if (group && !groups.some((g) => g.id === group)) {
      report.problems.push(`${file}: group ${group} is not in chapter_groups.snbt`);
      groups.push({ id: group, title: groupTitle(group) });
    }
    const subtitle =
      firstLine(lang.get(`chapter.${id}.chapter_subtitle`)) ?? firstLine(root.subtitle);
    const icon = itemOf(root.icon)?.id;
    const chapter: Chapter = {
      id,
      file: asString(root.filename) ?? file,
      title: firstLine(lang.get(`chapter.${id}.title`)) ?? firstLine(root.title) ?? humanize(file),
      ...(subtitle ? { subtitle } : {}),
      group,
      order: asNumber(root.order_index) ?? 0,
      ...(icon ? { icon } : {}),
      quests: [],
      links: asList(root.quest_links)
        .map((l) => objectId(asCompound(l)?.linked_quest))
        .filter((l): l is string => !!l),
    };
    chapters.push(chapter);

    for (const raw of asList(root.quests)) {
      const q = asCompound(raw);
      const qid = objectId(q?.id);
      if (!q || !qid) {
        report.problems.push(`${file}: a quest without an id`);
        continue;
      }
      if (seen.has(qid)) report.problems.push(`${file}: id ${qid} used twice`);
      seen.add(qid);
      unknown("quest", q);
      const tasks: QuestTask[] = [];
      for (const t of asList(q.tasks)) {
        const c = asCompound(t);
        if (!c) continue;
        unknown("task", c);
        const task = readTask(c, lang);
        if (!task) {
          report.problems.push(`${file}: a task without an id in quest ${qid}`);
          continue;
        }
        tasks.push(task);
        bump(report.tasksByType, task.type);
      }
      const rewards: QuestReward[] = [];
      for (const r of asList(q.rewards)) {
        const c = asCompound(r);
        if (!c) continue;
        unknown("reward", c);
        const reward = readReward(c, lang);
        if (!reward) continue;
        rewards.push(reward);
        bump(report.rewardsByType, reward.type);
      }
      const name = firstLine(lang.get(`quest.${qid}.title`)) ?? firstLine(q.title);
      const subtitle = firstLine(lang.get(`quest.${qid}.quest_subtitle`)) ?? firstLine(q.subtitle);
      const rule = asString(q.dependency_requirement) as DependencyRule | undefined;
      if (rule && !RULES.includes(rule)) report.problems.push(`${qid}: dependency rule ${rule}`);
      const hidden = asBool(q.invisible)
        ? "invisible"
        : asBool(q.hide_until_deps_complete)
          ? "until-deps-complete"
          : asBool(q.hide_until_deps_visible)
            ? "until-deps-visible"
            : undefined;
      const dependencies = [
        ...new Set(
          asList(q.dependencies)
            .map((d) => objectId(d))
            .filter((d): d is string => !!d),
        ),
      ];
      const minRequired = asNumber(q.min_required_dependencies);
      const icon = itemOf(q.icon)?.id;
      const quest: Quest = {
        id: qid,
        chapter: id,
        title: name ?? tasks[0]?.title ?? "Untitled quest",
        titled: !!name,
        ...(subtitle ? { subtitle } : {}),
        description: descriptionLines(lang.get(`quest.${qid}.quest_desc`) ?? q.description),
        x: asNumber(q.x) ?? 0,
        y: asNumber(q.y) ?? 0,
        optional: asBool(q.optional),
        ...(hidden ? { hidden } : {}),
        dependencies,
        requirement: rule && RULES.includes(rule) ? rule : "all_completed",
        ...(minRequired && minRequired > 0 ? { minRequired } : {}),
        ...(asBool(q.can_repeat) ? { repeatable: true } : {}),
        ...(asBool(q.require_sequential_tasks) ? { sequentialTasks: true } : {}),
        ...(icon ? { icon } : {}),
        tasks,
        rewards,
      };
      quests.push(quest);
      report.tasks += tasks.length;
      report.rewards += rewards.length;
      report.dependencies += dependencies.length;
      if (quest.optional) report.optional++;
      if (quest.hidden) report.hidden++;
      if (!quest.titled) report.untitled++;
    }
  }

  // A dependency may name a task rather than a quest (done when that task is): it stands for the
  // task's quest, and the task is kept beside it. One naming nothing in the book is left out.
  const questIds = new Set(quests.map((q) => q.id));
  const taskQuest = new Map(quests.flatMap((q) => q.tasks.map((t) => [t.id, q.id] as const)));
  for (const q of quests) {
    const deps: string[] = [];
    for (const d of q.dependencies) {
      const owner = taskQuest.get(d);
      if (questIds.has(d)) deps.push(d);
      else if (owner && owner !== q.id) {
        deps.push(owner);
        (q.taskDependencies ??= []).push(d);
        report.taskDependencies++;
      } else report.unresolved.push(`${q.id} -> ${d}`);
    }
    q.dependencies = [...new Set(deps)];
  }
  for (const c of chapters) {
    c.quests = dependencyOrder(
      quests.filter((q) => q.chapter === c.id),
      report.problems,
    );
    c.links = c.links.filter((l) => {
      if (questIds.has(l)) return true;
      report.problems.push(`${c.file}: link to missing quest ${l}`);
      return false;
    });
  }

  // Ungrouped chapters first, then the groups in their file's order; by order_index inside each.
  const rank = new Map(["", ...groups.map((g) => g.id)].map((g, i) => [g, i]));
  chapters.sort(
    (a, b) =>
      rank.get(a.group)! - rank.get(b.group)! || a.order - b.order || a.file.localeCompare(b.file),
  );

  report.chapters = chapters.length;
  report.quests = quests.length;
  report.unknownTaskTypes = Object.keys(report.tasksByType).filter(
    (t) => !TASK_TYPES.includes(t as TaskType),
  );
  report.unknownRewardTypes = Object.keys(report.rewardsByType).filter(
    (t) => !(REWARD_TYPES as readonly string[]).includes(t),
  );
  return { groups, chapters, quests, report };
}

/**
 * A chapter's quests, each after the quests of the same chapter it depends on: by depth (the
 * longest chain of dependencies above it), then top to bottom and left to right as drawn.
 */
export function dependencyOrder(quests: Quest[], problems: string[] = []): string[] {
  const byId = new Map(quests.map((q) => [q.id, q]));
  const depth = new Map<string, number>();
  const open = new Set<string>();
  const visit = (id: string): number => {
    const known = depth.get(id);
    if (known !== undefined) return known;
    if (open.has(id)) {
      problems.push(`dependency loop at ${id}`);
      return 0;
    }
    open.add(id);
    let d = 0;
    for (const dep of byId.get(id)!.dependencies) {
      if (byId.has(dep)) d = Math.max(d, visit(dep) + 1);
    }
    open.delete(id);
    depth.set(id, d);
    return d;
  };
  quests.forEach((q) => visit(q.id));
  return [...quests]
    .sort((a, b) => depth.get(a.id)! - depth.get(b.id)! || a.y - b.y || a.x - b.x)
    .map((q) => q.id);
}

/** The report as lines to print. */
export function describeReport(r: BookReport): string[] {
  const types = (m: Record<string, number>) =>
    Object.entries(m)
      .sort((a, b) => b[1] - a[1])
      .map(([k, n]) => `${k} ${n}`)
      .join(", ");
  const lines = [
    `${r.chapters} chapters, ${r.quests} quests (${r.optional} optional, ${r.hidden} hidden, ${r.untitled} named after their first task)`,
    `${r.tasks} tasks: ${types(r.tasksByType)}`,
    `${r.rewards} rewards: ${types(r.rewardsByType)}`,
    `${r.dependencies} dependencies (${r.taskDependencies} on a task of another quest)`,
  ];
  if (r.unknownTaskTypes.length) lines.push(`Unknown task types: ${r.unknownTaskTypes.join(", ")}`);
  if (r.unknownRewardTypes.length)
    lines.push(`Unknown reward types: ${r.unknownRewardTypes.join(", ")}`);
  if (Object.keys(r.unknownFields).length) lines.push(`Unknown fields: ${types(r.unknownFields)}`);
  if (r.unresolved.length)
    lines.push(`Dependencies on nothing in the book: ${r.unresolved.join("; ")}`);
  for (const p of r.problems) lines.push(`Problem: ${p}`);
  return lines;
}
