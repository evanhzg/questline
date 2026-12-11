// Autonomy levels (7.1). Every change the AI writes to an account goes through `submitChanges`: it finds
// each change's area (the planner, a game or a project), reads the level the owner set for it on
// /settings, and then applies the change at once, keeps it waiting for review, or turns it down.
//
//   L0 Observe    nothing is written
//   L1 Suggest    everything waits for Accept or Reject
//   L2 Assist     low-risk changes (estimates, goals inside blocks, new subtasks) apply at once, with Undo
//   L3 Autopilot  everything applies, up to the area's daily change budget; the rest waits
//
// A locked task is never changed on its own: its changes always wait. What applied is recorded as an
// applied proposal with a revision per change, so each one can be undone and the ledger counts it.
import { asAccount, type Db, type Prisma } from "@questline/db";
import { GAMES } from "./prefs";

import { BUDGET_MAX, DEFAULT_BUDGET, LEVELS, type Level } from "./levels";

export { BUDGET_MAX, DEFAULT_BUDGET, LEVELS, type Level };
/** The promotion suggestion: two weeks at the level, at 80% acceptance or more, over at least 10 changes. */
export const PROMOTE_DAYS = 14;
export const PROMOTE_RATE = 0.8;
export const PROMOTE_MIN = 10;
/** The daily digest, in minutes of the day in the account's zone: 08:00, over the last 24 hours. */
export const DIGEST_AT_MIN = 8 * 60;
/** The revision reason of an AI goal on a block (the planner's Undo looks for it). */
export const GOAL_REASON = "goal";
/** The proposal kinds this module reads: its own, the nightly goals, and suggested tasks from before 7.1. */
export const CHANGES_KIND = "changes";
export const GOALS_KIND = "block_goals";
/** The tailored walkthrough's applied proposals (5.10) count toward acceptance; they are undone on their page. */
export const TAILOR_KIND = "atmons-tailor";

const DAY_MS = 24 * 3_600_000;
const json = (v: unknown) => JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;

// --- Areas -----------------------------------------------------------------------------------------

const MINECRAFT = new Set<string>(
  GAMES.filter((g) => g.key === "atmons" || g.href.startsWith("/mc/")).map((g) => g.key),
);

/** A task's area: its game, else its project, else the planner (the general list and the plan). */
export function areaOf(t: { gameKey?: string | null; project?: string | null }): string {
  const game = t.gameKey?.trim();
  if (game) return `game:${game}`;
  const project = t.project?.trim();
  if (project) return `project:${project}`;
  return "planner";
}

export const isArea = (s: string) =>
  s === "planner" || /^game:\S{1,50}$/.test(s) || /^project:.{1,100}$/s.test(s);

const NAMES: Record<string, string> = { cs2: "CS2", minecraft: "Minecraft" };

export function areaLabel(area: string): string {
  if (area === "planner") return "Planner";
  if (area.startsWith("game:")) {
    const key = area.slice(5);
    return GAMES.find((g) => g.key === key)?.label ?? NAMES[key] ?? key;
  }
  return area.startsWith("project:") ? area.slice(8) : area;
}

/**
 * The level of an area nobody set: L2 for the planner and the Minecraft packs, whose goals and tailored
 * walkthrough applied at once before 7.1 (owner's choices in 3.4 and 5.10), L1 everywhere else.
 */
export const defaultLevel = (area: string): Level =>
  area === "planner" || (area.startsWith("game:") && MINECRAFT.has(area.slice(5))) ? 2 : 1;

// --- Settings --------------------------------------------------------------------------------------

export interface AutonomySettings {
  /** The levels the owner set, and since when (ISO). */
  areas: Record<string, { level: Level; since: string }>;
  budget: number;
  /** Promotion suggestions put aside, per area (ISO): asked again two weeks later. */
  dismissed: Record<string, string>;
}

const isLevel = (v: unknown): v is Level => v === 0 || v === 1 || v === 2 || v === 3;
const isIso = (v: unknown): v is string => typeof v === "string" && !Number.isNaN(Date.parse(v));

/** Reads `Account.autonomy`; anything unreadable falls back to the defaults. */
export function readAutonomy(raw: unknown): AutonomySettings {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const areas: AutonomySettings["areas"] = {};
  if (o.areas && typeof o.areas === "object") {
    for (const [area, v] of Object.entries(o.areas as Record<string, unknown>)) {
      const s = v as { level?: unknown; since?: unknown } | null;
      if (isArea(area) && s && isLevel(s.level) && isIso(s.since))
        areas[area] = { level: s.level, since: s.since };
    }
  }
  const dismissed: Record<string, string> = {};
  if (o.dismissed && typeof o.dismissed === "object") {
    for (const [area, at] of Object.entries(o.dismissed as Record<string, unknown>))
      if (isArea(area) && isIso(at)) dismissed[area] = at;
  }
  const budget =
    Number.isInteger(o.budget) && (o.budget as number) >= 1 && (o.budget as number) <= BUDGET_MAX
      ? (o.budget as number)
      : DEFAULT_BUDGET;
  return { areas, budget, dismissed };
}

/** The area's level, and since when it was set (null: never set, it is the default). */
export function levelOf(s: AutonomySettings, area: string): { level: Level; since: string | null } {
  return s.areas[area] ?? { level: defaultLevel(area), since: null };
}

export class AutonomyError extends Error {}

export type AutonomyEdit =
  { area: string; level: number } | { budget: number } | { dismiss: string };

/** One edit from /settings. Throws AutonomyError with a reason the page can show. */
export function editAutonomy(s: AutonomySettings, edit: AutonomyEdit, now: Date): AutonomySettings {
  if ("level" in edit) {
    if (!isArea(edit.area)) throw new AutonomyError("That area does not exist.");
    if (!isLevel(edit.level)) throw new AutonomyError("The level is L0 to L3.");
    if (levelOf(s, edit.area).level === edit.level && s.areas[edit.area]) return s;
    const dismissed = { ...s.dismissed };
    delete dismissed[edit.area];
    return {
      ...s,
      areas: { ...s.areas, [edit.area]: { level: edit.level, since: now.toISOString() } },
      dismissed,
    };
  }
  if ("budget" in edit) {
    if (!Number.isInteger(edit.budget) || edit.budget < 1 || edit.budget > BUDGET_MAX)
      throw new AutonomyError(`The budget is 1 to ${BUDGET_MAX} changes a day.`);
    return { ...s, budget: edit.budget };
  }
  if (!isArea(edit.dismiss)) throw new AutonomyError("That area does not exist.");
  return { ...s, dismissed: { ...s.dismissed, [edit.dismiss]: now.toISOString() } };
}

// --- Changes ---------------------------------------------------------------------------------------

export interface TaskDraft {
  title: string;
  detail?: string | null;
  gameKey?: string | null;
  project?: string | null;
  estimateMin?: number | null;
  priority?: number;
  dueAt?: string | null;
}
export interface TaskEdit {
  title?: string;
  detail?: string | null;
  priority?: number;
  dueAt?: string | null;
}
export interface GoalFields {
  goal: string | null;
  successCriterion: string | null;
  checkIn: string | null;
}

/** One change. `taskId` on a created task and `before` are filled in when it applies. */
export type Change =
  | { op: "create_task"; task: TaskDraft; taskId?: string }
  | { op: "add_subtask"; parentId: string; task: TaskDraft; taskId?: string }
  | { op: "set_estimate"; taskId: string; estimateMin: number; before?: number | null }
  | { op: "update_task"; taskId: string; fields: TaskEdit; before?: TaskEdit }
  | { op: "set_block_goal"; blockId: string; after: GoalFields; before: GoalFields };

/** Low-risk changes apply at L2: estimates, goals inside blocks and new subtasks. */
export const lowRisk = (c: Change) =>
  c.op === "set_estimate" || c.op === "set_block_goal" || c.op === "add_subtask";

export type Route = "apply" | "wait" | "refuse";

/**
 * The gate, for one change. `budgetLeft` is what L3 may still apply in the area today; a locked task's
 * changes always wait.
 */
export function route(
  level: Level,
  change: Change,
  ctx: { locked: boolean; budgetLeft: number },
): Route {
  if (level === 0) return "refuse";
  if (level === 1 || ctx.locked) return "wait";
  if (level === 2) return lowRisk(change) ? "apply" : "wait";
  return ctx.budgetLeft > 0 ? "apply" : "wait";
}

/** What a proposal written by this module holds. Suggested tasks from before 7.1 have no kind. */
export interface ChangeOps {
  kind?: string;
  reason: string;
  area?: string;
  changes: Change[];
  /** Indexes of the changes that applied (all of an applied proposal's, unless the owner picked some). */
  applied?: number[];
  /** Indexes undone since. */
  undone?: number[];
  refused?: { index: number; why: string }[];
  decision?: Record<string, unknown>;
}

const OPS = new Set([
  "create_task",
  "add_subtask",
  "set_estimate",
  "update_task",
  "set_block_goal",
]);

/** The changes of a stored proposal of a kind this module reads, or null. */
export function readOps(raw: unknown): ChangeOps | null {
  const o = raw as ChangeOps | null;
  if (!o || typeof o !== "object" || !Array.isArray(o.changes)) return null;
  if (o.kind !== undefined && o.kind !== CHANGES_KIND && o.kind !== GOALS_KIND) return null;
  if (!o.changes.every((c) => c && typeof c === "object" && OPS.has((c as Change).op))) return null;
  return { ...o, reason: typeof o.reason === "string" ? o.reason : "" };
}

const nums = (v: unknown): number[] =>
  Array.isArray(v) ? v.filter((i): i is number => Number.isInteger(i)) : [];

/** Indexes of an applied proposal's changes that are still in force. */
export function inForce(ops: {
  changes: unknown[];
  applied?: unknown;
  undone?: unknown;
  decision?: unknown;
  finished?: unknown;
}): number[] {
  const all = ops.changes.map((_, i) => i);
  const accepted = (ops.decision as { accepted?: unknown } | undefined)?.accepted;
  const applied = Array.isArray(ops.applied)
    ? nums(ops.applied)
    : Array.isArray(accepted)
      ? nums(accepted)
      : all;
  const off = new Set(nums(ops.undone));
  return applied.filter((i) => !off.has(i) && i < ops.changes.length);
}

type Tx = Prisma.TransactionClient;

interface Target {
  area: string;
  locked: boolean;
  why?: string;
}

/** Each change's area and lock, read from the tasks and blocks it names (this account's only). */
async function targets(tx: Tx, accountId: string, changes: Change[]): Promise<Target[]> {
  const taskIds = changes.flatMap((c) =>
    c.op === "add_subtask"
      ? [c.parentId]
      : "taskId" in c && c.op !== "create_task"
        ? [c.taskId]
        : [],
  );
  const blockIds = changes.flatMap((c) => (c.op === "set_block_goal" ? [c.blockId] : []));
  const [tasks, blocks] = await Promise.all([
    taskIds.length
      ? tx.task.findMany({
          where: { accountId, id: { in: taskIds } },
          select: { id: true, gameKey: true, project: true, locked: true },
        })
      : [],
    blockIds.length
      ? tx.block.findMany({
          where: { dayPlan: { accountId }, id: { in: blockIds } },
          select: { id: true, task: { select: { locked: true } } },
        })
      : [],
  ]);
  const task = new Map(tasks.map((t) => [t.id, t]));
  const block = new Map(blocks.map((b) => [b.id, b]));
  return changes.map((c): Target => {
    if (c.op === "create_task") return { area: areaOf(c.task), locked: false };
    if (c.op === "set_block_goal") {
      const b = block.get(c.blockId);
      return b
        ? { area: "planner", locked: Boolean(b.task?.locked) }
        : { area: "planner", locked: false, why: "no block with that id" };
    }
    const id = c.op === "add_subtask" ? c.parentId : c.taskId;
    const t = task.get(id);
    if (!t) return { area: "planner", locked: false, why: "no task with that id" };
    // A new subtask is not locked itself: it waits only when its parent is.
    return { area: areaOf(t), locked: t.locked };
  });
}

/** Changes the AI applied on its own in an area since `from`, still in force or not. */
async function appliedSince(tx: Tx, accountId: string, area: string, from: Date): Promise<number> {
  const rows = await tx.proposal.findMany({
    where: { accountId, area, status: "APPLIED", autonomy: { gte: 2 }, decidedAt: { gte: from } },
    select: { ops: true },
  });
  return rows.reduce((n, r) => {
    const o = r.ops as { changes?: unknown[]; applied?: unknown } | null;
    return n + (Array.isArray(o?.applied) ? nums(o.applied).length : (o?.changes?.length ?? 0));
  }, 0);
}

const clean = (s: string | null | undefined, max: number) =>
  s == null ? null : s.replace(/\s+/g, " ").trim().slice(0, max);

/** Applies one change; returns it with what it replaced, or null when its task or block is gone. */
export async function applyChange(
  tx: Tx,
  accountId: string,
  change: Change,
  runId: string | null,
  now: Date,
): Promise<Change | null> {
  const revision = (entity: string, before: unknown, after: unknown, reason: string) =>
    tx.revision.create({
      data: {
        accountId,
        entity,
        before: before === undefined ? undefined : json(before),
        after: json(after),
        actor: "AI",
        aiRunId: runId,
        reason,
        createdAt: now,
      },
    });
  switch (change.op) {
    case "create_task":
    case "add_subtask": {
      let parent: { id: string; gameKey: string | null; project: string | null } | null = null;
      if (change.op === "add_subtask") {
        parent = await tx.task.findFirst({
          where: { id: change.parentId, accountId },
          select: { id: true, gameKey: true, project: true },
        });
        if (!parent) return null;
      }
      const t = change.task;
      const task = await tx.task.create({
        data: {
          accountId,
          createdBy: "AI",
          title: t.title,
          detail: t.detail ?? null,
          gameKey: t.gameKey ?? parent?.gameKey ?? null,
          project: t.project ?? parent?.project ?? null,
          estimateMin: t.estimateMin ?? null,
          priority: t.priority ?? 0,
          dueAt: t.dueAt ? new Date(t.dueAt) : null,
          parentId: parent?.id ?? null,
        },
      });
      await revision(`task:${task.id}`, undefined, task, "created");
      return { ...change, taskId: task.id };
    }
    case "set_estimate": {
      const t = await tx.task.findFirst({
        where: { id: change.taskId, accountId },
        select: { estimateMin: true },
      });
      if (!t) return null;
      await tx.task.update({
        where: { id: change.taskId },
        data: { estimateMin: change.estimateMin },
      });
      await revision(
        `task:${change.taskId}`,
        { estimateMin: t.estimateMin },
        { estimateMin: change.estimateMin },
        "estimate",
      );
      return { ...change, before: t.estimateMin };
    }
    case "update_task": {
      const t = await tx.task.findFirst({ where: { id: change.taskId, accountId } });
      if (!t) return null;
      const keys = Object.keys(change.fields) as (keyof TaskEdit)[];
      const before: TaskEdit = Object.fromEntries(
        keys.map((k) => [k, k === "dueAt" ? (t.dueAt?.toISOString() ?? null) : t[k]]),
      );
      const { dueAt, ...rest } = change.fields;
      await tx.task.update({
        where: { id: change.taskId },
        data: {
          ...rest,
          ...(dueAt !== undefined ? { dueAt: dueAt ? new Date(dueAt) : null } : {}),
        },
      });
      await revision(`task:${change.taskId}`, before, change.fields, "edited");
      return { ...change, before };
    }
    case "set_block_goal": {
      const b = await tx.block.findFirst({
        where: { id: change.blockId, dayPlan: { accountId } },
        select: { goal: true, successCriterion: true, checkIn: true },
      });
      if (!b) return null;
      await tx.block.update({ where: { id: change.blockId }, data: change.after });
      await revision(`block:${change.blockId}`, b, change.after, GOAL_REASON);
      return { ...change, before: b };
    }
  }
}

export interface SubmitResult {
  /** Changes applied at once. */
  applied: number;
  /** Changes waiting for review. */
  waiting: number;
  /** Changes turned down, by their index in the input, and why. */
  refused: { index: number; why: string }[];
  appliedIds: string[];
  waitingIds: string[];
}

/**
 * The one way the AI changes an account (7.1). Changes are grouped by area; each area's level decides
 * which apply now (one applied proposal per area) and which wait (one pending proposal per area).
 * Run it inside the account's transaction.
 */
export async function submitChanges(
  tx: Tx,
  accountId: string,
  input: { reason: string; changes: Change[]; runId: string | null; kind?: string },
  now = new Date(),
): Promise<SubmitResult> {
  const account = await tx.account.findUniqueOrThrow({
    where: { id: accountId },
    select: { autonomy: true },
  });
  const settings = readAutonomy(account.autonomy);
  const found = await targets(tx, accountId, input.changes);
  const kind = input.kind ?? CHANGES_KIND;
  const reason = clean(input.reason, 500) ?? "";
  const result: SubmitResult = {
    applied: 0,
    waiting: 0,
    refused: [],
    appliedIds: [],
    waitingIds: [],
  };

  const byArea = new Map<string, number[]>();
  found.forEach((t, i) => {
    if (t.why) return void result.refused.push({ index: i, why: t.why });
    byArea.set(t.area, [...(byArea.get(t.area) ?? []), i]);
  });

  for (const [area, indexes] of byArea) {
    const { level } = levelOf(settings, area);
    let budgetLeft =
      level === 3
        ? settings.budget -
          (await appliedSince(tx, accountId, area, new Date(now.getTime() - DAY_MS)))
        : 0;
    const apply: number[] = [];
    const wait: number[] = [];
    for (const i of indexes) {
      const r = route(level, input.changes[i]!, { locked: found[i]!.locked, budgetLeft });
      if (r === "apply") {
        apply.push(i);
        if (level === 3) budgetLeft--;
      } else if (r === "wait") wait.push(i);
      else
        result.refused.push({
          index: i,
          why: `${areaLabel(area)} is set to Observe (L0): the AI may not change it`,
        });
    }

    if (apply.length) {
      const done: Change[] = [];
      for (const i of apply) {
        const c = await applyChange(tx, accountId, input.changes[i]!, input.runId, now);
        if (c) done.push(c);
        else result.refused.push({ index: i, why: "its task or block is gone" });
      }
      if (done.length) {
        const p = await tx.proposal.create({
          data: {
            accountId,
            aiRunId: input.runId,
            area,
            status: "APPLIED",
            autonomy: level,
            decidedAt: now,
            createdAt: now,
            ops: json({ kind, reason, area, changes: done, applied: done.map((_, j) => j) }),
          },
          select: { id: true },
        });
        result.applied += done.length;
        result.appliedIds.push(p.id);
      }
    }
    if (wait.length) {
      const p = await tx.proposal.create({
        data: {
          accountId,
          aiRunId: input.runId,
          area,
          // Waiting changes are suggestions (L1) whatever the area's level: once accepted, they are the
          // owner's decision, not the AI's own, and the digest and the L3 budget leave them out.
          autonomy: 1,
          createdAt: now,
          ops: json({ kind, reason, area, changes: wait.map((i) => input.changes[i]) }),
        },
        select: { id: true },
      });
      result.waiting += wait.length;
      result.waitingIds.push(p.id);
    }
  }
  result.refused.sort((a, b) => a.index - b.index);
  return result;
}

// --- Undo ------------------------------------------------------------------------------------------

export type UndoResult = "undone" | "changed" | "missing";

/** Key order does not count: Postgres stores JSON objects with its own key order. */
const canon = (v: unknown): unknown =>
  v && typeof v === "object" && !Array.isArray(v)
    ? Object.fromEntries(
        Object.keys(v)
          .sort()
          .map((k) => [k, canon((v as Record<string, unknown>)[k])]),
      )
    : (v ?? null);
const same = (a: unknown, b: unknown) => JSON.stringify(canon(a)) === JSON.stringify(canon(b));

/**
 * Undoes one applied change, when what it wrote is still there. "changed": someone changed it since,
 * so it is left as it is; "missing": no such change in force on this account.
 */
export async function undoChange(
  tx: Tx,
  accountId: string,
  proposalId: string,
  index: number,
  now = new Date(),
): Promise<UndoResult> {
  const row = await tx.proposal.findFirst({
    where: { id: proposalId, accountId, status: "APPLIED" },
    select: { ops: true, aiRunId: true },
  });
  const ops = readOps(row?.ops);
  if (!row || !ops || !inForce(ops).includes(index)) return "missing";
  const c = ops.changes[index]!;
  const revert = (entity: string, before: unknown, after: unknown) =>
    tx.revision.create({
      data: {
        accountId,
        entity,
        before: json(before),
        after: after === undefined ? undefined : json(after),
        actor: "USER",
        aiRunId: row.aiRunId,
        reason: "reverted",
        createdAt: now,
      },
    });

  switch (c.op) {
    case "create_task":
    case "add_subtask": {
      const t = c.taskId ? await tx.task.findFirst({ where: { id: c.taskId, accountId } }) : null;
      if (t) {
        const touched = await tx.revision.count({
          where: { accountId, entity: `task:${t.id}`, actor: "USER" },
        });
        if (touched || t.status !== "TODO") return "changed";
        await tx.task.delete({ where: { id: t.id } });
        await revert(`task:${t.id}`, t, undefined);
      }
      break;
    }
    case "set_estimate": {
      const t = await tx.task.findFirst({
        where: { id: c.taskId, accountId },
        select: { estimateMin: true },
      });
      if (!t) break;
      if (t.estimateMin !== c.estimateMin) return "changed";
      await tx.task.update({ where: { id: c.taskId }, data: { estimateMin: c.before ?? null } });
      await revert(
        `task:${c.taskId}`,
        { estimateMin: c.estimateMin },
        { estimateMin: c.before ?? null },
      );
      break;
    }
    case "update_task": {
      const t = await tx.task.findFirst({ where: { id: c.taskId, accountId } });
      if (!t) break;
      const before = c.before ?? {};
      const keys = Object.keys(c.fields) as (keyof TaskEdit)[];
      const now_ = (k: keyof TaskEdit) => (k === "dueAt" ? (t.dueAt?.toISOString() ?? null) : t[k]);
      const at = (v: unknown, k: keyof TaskEdit) =>
        k === "dueAt" && typeof v === "string" ? new Date(v).toISOString() : v;
      if (keys.some((k) => !same(now_(k), at(c.fields[k], k)))) return "changed";
      const { dueAt, ...rest } = before;
      await tx.task.update({
        where: { id: c.taskId },
        data: {
          ...rest,
          ...(dueAt !== undefined ? { dueAt: dueAt ? new Date(dueAt) : null } : {}),
        },
      });
      await revert(`task:${c.taskId}`, c.fields, before);
      break;
    }
    case "set_block_goal": {
      const b = await tx.block.findFirst({
        where: { id: c.blockId, dayPlan: { accountId } },
        select: { goal: true, successCriterion: true, checkIn: true },
      });
      if (!b) break;
      if (!same(b, c.after)) return "changed";
      await tx.block.update({ where: { id: c.blockId }, data: c.before });
      await revert(`block:${c.blockId}`, c.after, c.before);
      break;
    }
  }
  await markUndone(tx, proposalId, row.ops, index);
  return "undone";
}

async function markUndone(tx: Tx, proposalId: string, raw: unknown, index: number) {
  const o = raw as { undone?: unknown };
  const undone = [...new Set([...nums(o.undone), index])].sort((a, b) => a - b);
  await tx.proposal.update({
    where: { id: proposalId },
    data: { ops: json({ ...(raw as object), undone }) },
  });
}

/**
 * Records that a block's AI goal was undone on the planner (its own Undo, by revision), so the ledger
 * counts it as turned down. Looks at the goal sets of the last week.
 */
export async function markGoalUndone(tx: Tx, accountId: string, blockId: string, now = new Date()) {
  const rows = await tx.proposal.findMany({
    where: {
      accountId,
      status: "APPLIED",
      ops: { path: ["kind"], equals: GOALS_KIND },
      createdAt: { gte: new Date(now.getTime() - 7 * DAY_MS) },
    },
    orderBy: { createdAt: "desc" },
    select: { id: true, ops: true },
  });
  for (const r of rows) {
    const ops = readOps(r.ops);
    if (!ops) continue;
    const i = inForce(ops).find((j) => {
      const c = ops.changes[j]!;
      return c.op === "set_block_goal" && c.blockId === blockId;
    });
    if (i !== undefined) return void (await markUndone(tx, r.id, r.ops, i));
  }
}

// --- The ledger: acceptance, promotion, digest --------------------------------------------------

export interface AreaStats {
  accepted: number;
  rejected: number;
  /** When the area's first AI change was written: the level's start when the owner never set one. */
  first: Date | null;
}

const COUNTED = new Set([undefined, CHANGES_KIND, GOALS_KIND, TAILOR_KIND]);

/**
 * Acceptance per area over the last two weeks: a change counts as accepted when it applied (by the
 * owner, or on its own) and was not undone; turned down when rejected, left unticked or undone.
 */
export async function acceptance(
  tx: Tx,
  accountId: string,
  now = new Date(),
): Promise<Map<string, AreaStats>> {
  const from = new Date(now.getTime() - PROMOTE_DAYS * DAY_MS);
  const [rows, firsts] = await Promise.all([
    tx.proposal.findMany({
      where: {
        accountId,
        area: { not: null },
        status: { in: ["APPLIED", "REJECTED"] },
        createdAt: { gte: from },
      },
      select: { area: true, status: true, ops: true },
    }),
    tx.proposal.groupBy({
      by: ["area"],
      where: { accountId, area: { not: null } },
      _min: { createdAt: true },
    }),
  ]);
  const out = new Map<string, AreaStats>();
  const get = (area: string) => {
    let s = out.get(area);
    if (!s) out.set(area, (s = { accepted: 0, rejected: 0, first: null }));
    return s;
  };
  for (const f of firsts) if (f.area) get(f.area).first = f._min.createdAt;
  for (const r of rows) {
    const o = r.ops as { kind?: string; changes?: unknown[] } | null;
    if (!o || !Array.isArray(o.changes) || !COUNTED.has(o.kind)) continue;
    const s = get(r.area!);
    const n = o.changes.length;
    if (r.status === "REJECTED") {
      s.rejected += n;
      continue;
    }
    // A tailor change marked done counts as kept.
    const kept = inForce({ ...o, changes: o.changes }).length;
    s.accepted += kept;
    s.rejected += n - kept;
  }
  return out;
}

/** True when Questline should suggest moving the area one level up. */
export function shouldPromote(
  s: AutonomySettings,
  area: string,
  stats: AreaStats | undefined,
  now = new Date(),
): boolean {
  const { level, since } = levelOf(s, area);
  if (level !== 1 && level !== 2) return false;
  const start = since ? new Date(since) : stats?.first;
  if (!start || now.getTime() - start.getTime() < PROMOTE_DAYS * DAY_MS) return false;
  const put = s.dismissed[area];
  if (put && now.getTime() - Date.parse(put) < PROMOTE_DAYS * DAY_MS) return false;
  const total = (stats?.accepted ?? 0) + (stats?.rejected ?? 0);
  return total >= PROMOTE_MIN && stats!.accepted / total >= PROMOTE_RATE;
}

export interface Digest {
  /** AI changes applied on their own in the window and still in force. */
  total: number;
  byArea: { area: string; label: string; count: number }[];
  /** Proposals waiting for review now. */
  waiting: number;
}

/** What the AI did on its own between `from` and `to`, for the daily digest. */
export async function digestOf(tx: Tx, accountId: string, from: Date, to: Date): Promise<Digest> {
  const [rows, waiting] = await Promise.all([
    tx.proposal.findMany({
      where: {
        accountId,
        area: { not: null },
        status: "APPLIED",
        autonomy: { gte: 2 },
        decidedAt: { gte: from, lt: to },
      },
      select: { area: true, ops: true },
    }),
    tx.proposal.count({
      where: { accountId, status: "PENDING", NOT: { ops: { path: ["kind"], equals: "builds" } } },
    }),
  ]);
  const counts = new Map<string, number>();
  for (const r of rows) {
    const o = r.ops as { kind?: string; changes?: unknown[] } | null;
    if (!o || !Array.isArray(o.changes) || !COUNTED.has(o.kind)) continue;
    const n = inForce({ ...o, changes: o.changes }).length;
    if (n) counts.set(r.area!, (counts.get(r.area!) ?? 0) + n);
  }
  const byArea = [...counts]
    .map(([area, count]) => ({ area, label: areaLabel(area), count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
  return { total: byArea.reduce((n, a) => n + a.count, 0), byArea, waiting };
}

/** The digest's notice text, or null on a day with nothing to tell. */
export function digestText(d: Digest): { title: string; body: string } | null {
  if (!d.total) return null;
  const parts = d.byArea.map((a) => `${a.label} ${a.count}`).join(" · ");
  const wait = d.waiting ? ` · ${d.waiting} waiting for you` : "";
  return {
    title: `The AI made ${d.total} ${d.total === 1 ? "change" : "changes"} on its own`,
    body: `${parts}${wait}. Undo any of them on Quests.`,
  };
}

// --- What the owner sees ---------------------------------------------------------------------------

export interface AppliedLine {
  proposalId: string;
  index: number;
  area: string;
  areaLabel: string;
  op: Change["op"];
  text: string;
  at: string;
  undone: boolean;
}

const minutes = (m: number | null | undefined) =>
  m == null ? "none" : m >= 60 && m % 60 === 0 ? `${m / 60} h` : `${m} min`;

/** One line for a change, with the task titles it names. */
export function describe(c: Change, titles: Map<string, string>): string {
  const of = (id: string) => titles.get(id) ?? "a task";
  switch (c.op) {
    case "create_task":
      return `New quest: ${c.task.title}`;
    case "add_subtask":
      return `Subtask of ${of(c.parentId)}: ${c.task.title}`;
    case "set_estimate":
      return `${of(c.taskId)}: estimate ${c.before !== undefined ? `${minutes(c.before)} → ` : ""}${minutes(c.estimateMin)}`;
    case "update_task":
      return `${of(c.taskId)}: ${Object.keys(c.fields).join(", ")} changed`;
    case "set_block_goal":
      return `Block goal: ${c.after.goal ?? "none"}`;
  }
}

/** Titles of the tasks the changes name, for `describe`. */
export async function titlesFor(
  tx: Tx,
  accountId: string,
  changes: Change[],
): Promise<Map<string, string>> {
  const ids = [
    ...new Set(
      changes.flatMap((c) =>
        c.op === "add_subtask"
          ? [c.parentId]
          : c.op === "set_estimate" || c.op === "update_task"
            ? [c.taskId]
            : [],
      ),
    ),
  ];
  if (!ids.length) return new Map();
  const rows = await tx.task.findMany({
    where: { accountId, id: { in: ids } },
    select: { id: true, title: true },
  });
  return new Map(rows.map((r) => [r.id, r.title]));
}

/** The AI's own changes of the last `days` days, newest first, for the panel with the Undo buttons. */
export async function appliedLines(
  db: Db,
  accountId: string,
  now = new Date(),
  days = 2,
): Promise<AppliedLine[]> {
  return asAccount(db, accountId, async (tx) => {
    const rows = await tx.proposal.findMany({
      where: {
        accountId,
        status: "APPLIED",
        autonomy: { gte: 2 },
        decidedAt: { gte: new Date(now.getTime() - days * DAY_MS) },
      },
      orderBy: { decidedAt: "desc" },
      take: 50,
      select: { id: true, area: true, ops: true, decidedAt: true },
    });
    const read = rows.flatMap((r) => {
      const ops = readOps(r.ops);
      return ops ? [{ r, ops }] : [];
    });
    const titles = await titlesFor(
      tx,
      accountId,
      read.flatMap((x) => x.ops.changes),
    );
    return read.flatMap(({ r, ops }) => {
      const live = new Set(inForce(ops));
      const applied = new Set(
        Array.isArray(ops.applied) ? ops.applied : ops.changes.map((_, i) => i),
      );
      const area = r.area ?? "planner";
      return ops.changes.flatMap((c, index) =>
        applied.has(index)
          ? [
              {
                proposalId: r.id,
                index,
                area,
                areaLabel: areaLabel(area),
                op: c.op,
                text: describe(c, titles),
                at: (r.decidedAt ?? now).toISOString(),
                undone: !live.has(index),
              },
            ]
          : [],
      );
    });
  });
}
