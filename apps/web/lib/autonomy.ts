import { z } from "zod";
import { asAccount, type Db } from "@questline/db";
import {
  acceptance,
  areaLabel,
  areaOf,
  editAutonomy,
  levelOf,
  readAutonomy,
  readOps,
  shouldPromote,
  undoChange,
  type AutonomyEdit,
  type Level,
  type UndoResult,
} from "@questline/planner/autonomy";
import { GAMES, readPrefs } from "@questline/planner/prefs";

export interface AreaView {
  area: string;
  label: string;
  level: Level;
  /** False while the area is at its default level. */
  set: boolean;
  accepted: number;
  rejected: number;
  /** Two weeks at 80% or more: suggest the next level. */
  promote: boolean;
}

export interface AutonomyView {
  budget: number;
  areas: AreaView[];
}

/**
 * The areas on /settings: the planner, each game shown, any other game or project the tasks name, and
 * any area with a level or an AI change on record. Each with its level and two weeks of acceptance.
 */
export async function loadAutonomy(
  db: Db,
  accountId: string,
  now = new Date(),
): Promise<AutonomyView> {
  return asAccount(db, accountId, async (tx) => {
    const [account, tasks, stats] = await Promise.all([
      tx.account.findUniqueOrThrow({
        where: { id: accountId },
        select: { autonomy: true, prefs: true },
      }),
      tx.task.findMany({
        where: { accountId, OR: [{ gameKey: { not: null } }, { project: { not: null } }] },
        distinct: ["gameKey", "project"],
        select: { gameKey: true, project: true },
      }),
      acceptance(tx, accountId, now),
    ]);
    const s = readAutonomy(account.autonomy);
    const hidden = new Set<string>(readPrefs(account.prefs).hiddenGames);
    const shown = GAMES.filter((g) => !hidden.has(g.key)).map((g) => `game:${g.key}`);
    const others = new Set([...tasks.map(areaOf), ...Object.keys(s.areas), ...stats.keys()]);
    const games = [...others].filter((a) => a.startsWith("game:") && !shown.includes(a)).sort();
    const projects = [...others].filter((a) => a.startsWith("project:")).sort();
    const order = ["planner", ...shown, ...games, ...projects];
    return {
      budget: s.budget,
      areas: order.map((area) => {
        const st = stats.get(area);
        return {
          area,
          label: areaLabel(area),
          level: levelOf(s, area).level,
          set: Boolean(s.areas[area]),
          accepted: st?.accepted ?? 0,
          rejected: st?.rejected ?? 0,
          promote: shouldPromote(s, area, st, now),
        };
      }),
    };
  });
}

export const autonomyInput: z.ZodType<AutonomyEdit> = z.union([
  z.object({ area: z.string().min(1).max(120), level: z.number().int() }).strict(),
  z.object({ budget: z.number().int() }).strict(),
  z.object({ dismiss: z.string().min(1).max(120) }).strict(),
]);

/** One edit from /settings. Throws AutonomyError. */
export async function saveAutonomy(
  db: Db,
  accountId: string,
  edit: AutonomyEdit,
  now = new Date(),
) {
  await asAccount(db, accountId, async (tx) => {
    const a = await tx.account.findUniqueOrThrow({
      where: { id: accountId },
      select: { autonomy: true },
    });
    const next = editAutonomy(readAutonomy(a.autonomy), edit, now);
    await tx.account.update({
      where: { id: accountId },
      data: { autonomy: JSON.parse(JSON.stringify(next)) },
    });
  });
  return loadAutonomy(db, accountId, now);
}

export const undoInput = z.object({ index: z.number().int().min(0).max(200) }).strict();

/** Undoes one of the AI's own changes. `taskId`: the task it touched, if any, for the live pages. */
export const undoAiChange = (
  db: Db,
  accountId: string,
  proposalId: string,
  index: number,
): Promise<{ result: UndoResult; taskId: string | null }> =>
  asAccount(db, accountId, async (tx) => {
    const row = await tx.proposal.findFirst({
      where: { id: proposalId, accountId },
      select: { ops: true },
    });
    const c = readOps(row?.ops)?.changes[index];
    const taskId =
      !c || c.op === "set_block_goal"
        ? null
        : c.op === "add_subtask" || c.op === "create_task"
          ? (c.taskId ?? null)
          : c.taskId;
    return { result: await undoChange(tx, accountId, proposalId, index), taskId };
  });
