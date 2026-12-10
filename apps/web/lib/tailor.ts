// The tailored walkthrough on the website (5.10): "For you" on /atmons/walkthrough. The rules part
// (your route's order, done steps out, what you hold against what to bring) is worked out on each look;
// the AI's changes come from the runner's `tailor` job, applied at once (owner's choice) and undone here.
import { z } from "zod";
import { asAccount, type Db } from "@questline/db";
import { asTailorOps, type TailoredWalkthrough, type TailorOps } from "@questline/minecraft";
import { goalWords, loadTailorState } from "@questline/minecraft/tailor-store";
import { loadQuests, type Pack } from "./atmons-route";
import { packTexts } from "./atmons-text";
import { json } from "./tasks";

export type TailoredView = {
  tailored: TailoredWalkthrough;
  /** The goal the route heads for, in words. */
  goal: string;
  /** The linked player whose inventory the steps are checked against, when one has reported. */
  player: { name: string; at: string; inventory: boolean } | null;
};

/** The account's tailored walkthrough. Null when the pack has no walkthrough yet. */
export async function loadTailored(
  db: Db,
  accountId: string,
  pack: Pack,
  lang = "en",
): Promise<TailoredView | null> {
  const [quests, texts] = await Promise.all([
    loadQuests(db, pack),
    lang !== "en" ? packTexts(db, pack.id, lang) : Promise.resolve(undefined),
  ]);
  const state = await loadTailorState(db, accountId, pack, { quests, lang, texts });
  if (!state) return null;
  const s = state.situation;
  return {
    tailored: state.tailored,
    goal: goalWords(state.goal, pack, quests, lang, texts),
    player: s ? { name: s.name, at: s.updatedAt.toISOString(), inventory: !!s.inventory } : null,
  };
}

export const tailorChangeInput = z
  .object({
    proposal: z.string().min(1).max(64),
    index: z.number().int().min(0).max(100),
    /** undo: the change no longer applies (a skipped step comes back); finish: an added step is done. */
    action: z.enum(["undo", "finish"]),
  })
  .strict();
export type TailorChangeInput = z.infer<typeof tailorChangeInput>;

/** The ops with the change undone or finished. Null when the change is not one this can apply to. */
export function changedOps(ops: TailorOps, input: Pick<TailorChangeInput, "index" | "action">) {
  const change = ops.changes[input.index];
  if (!change) return null;
  if (input.action === "finish") {
    if (change.op !== "add") return null;
    return {
      ...ops,
      finished: [...new Set([...(ops.finished ?? []), input.index])].sort((a, b) => a - b),
    };
  }
  return {
    ...ops,
    undone: [...new Set([...(ops.undone ?? []), input.index])].sort((a, b) => a - b),
  };
}

/**
 * Undoes one of the AI's changes, or marks a step it added done, on this account's own applied tailor
 * proposal. False when there is no such change.
 */
export async function changeTailor(
  db: Db,
  accountId: string,
  input: TailorChangeInput,
): Promise<boolean> {
  return asAccount(db, accountId, async (tx) => {
    const row = await tx.proposal.findFirst({
      where: { id: input.proposal, accountId, status: "APPLIED" },
      select: { ops: true },
    });
    const ops = asTailorOps(row?.ops);
    const next = ops && changedOps(ops, input);
    if (!next) return false;
    await tx.proposal.update({ where: { id: input.proposal }, data: { ops: json(next) } });
    return true;
  });
}
