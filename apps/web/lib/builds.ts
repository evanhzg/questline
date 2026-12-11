// The builds library's review (5.8): the AI's checked drafts wait as proposals on the owner's account;
// accepting some marks the proposal applied with the keys chosen, and the runner then writes those to
// the shared library (the app role may only read it). Nothing here writes game data.
import { z } from "zod";
import { asAccount, type Db } from "@questline/db";
import {
  asBuildsOps,
  BUILDS_PROPOSAL,
  STRUCTURE_PROPOSAL,
  type BuildDraft,
  type WalkthroughChapter,
} from "@questline/minecraft";
import type { StepRef } from "./builds-view";
import { json } from "./tasks";

/**
 * True for a builds proposal's ops, or an AI model's (5.12): both are reviewed on /atmons/builds, and the
 * task proposals panel leaves them out.
 */
export const isBuildsProposal = (ops: unknown) => {
  const kind = (ops as { kind?: unknown } | null)?.kind;
  return kind === BUILDS_PROPOSAL || kind === STRUCTURE_PROPOSAL;
};

export const buildsDecision = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("accept"),
      keys: z.array(z.string().min(1).max(80)).min(1).max(20),
    })
    .strict(),
  z.object({ action: z.literal("reject"), reason: z.string().trim().max(500).optional() }).strict(),
]);

export type BuildsDecision = z.infer<typeof buildsDecision>;

export interface WaitingBuilds {
  id: string;
  createdAt: string;
  chapter: string;
  chapterTitle: string;
  builds: BuildDraft[];
  /** Drafts the checker turned down, and why. */
  rejected: string[];
}

/** Build drafts waiting for this account's answer, for one pack (or every pack), oldest first. */
export const waitingBuilds = (
  db: Db,
  accountId: string,
  packId?: string,
): Promise<WaitingBuilds[]> =>
  asAccount(db, accountId, async (tx) => {
    const rows = await tx.proposal.findMany({
      where: { accountId, status: "PENDING" },
      orderBy: { createdAt: "asc" },
      select: { id: true, ops: true, createdAt: true },
    });
    return rows.flatMap((r) => {
      const ops = asBuildsOps(r.ops);
      if (!ops || (packId && ops.packId !== packId)) return [];
      return [
        {
          id: r.id,
          createdAt: r.createdAt.toISOString(),
          chapter: ops.chapter,
          chapterTitle: ops.chapterTitle,
          builds: ops.builds,
          rejected: ops.rejected,
        },
      ];
    });
  });

/**
 * Answers a builds proposal: the keys accepted (the rest turned down with it), or all turned down.
 * Null when it is not a builds proposal waiting for this account; "invalid" for a key it does not hold.
 * Only one request can win, so a double tap answers once.
 */
export const decideBuilds = (db: Db, accountId: string, id: string, d: BuildsDecision) =>
  asAccount(db, accountId, async (tx): Promise<true | "invalid" | null> => {
    const row = await tx.proposal.findFirst({ where: { id, accountId, status: "PENDING" } });
    const ops = row ? asBuildsOps(row.ops) : null;
    if (!row || !ops) return null;
    const keys = new Set(ops.builds.map((b) => b.key));
    if (
      d.action === "accept" &&
      (new Set(d.keys).size !== d.keys.length || d.keys.some((k) => !keys.has(k)))
    )
      return "invalid";
    const decision =
      d.action === "accept"
        ? { accepted: d.keys }
        : { accepted: [], ...(d.reason ? { reason: d.reason } : {}) };
    const { count } = await tx.proposal.updateMany({
      where: { id, accountId, status: "PENDING" },
      data: {
        status: d.action === "accept" ? "APPLIED" : "REJECTED",
        decidedAt: new Date(),
        ops: json({ ...ops, decision }),
      },
    });
    return count === 1 ? true : null;
  });

/**
 * The walkthrough's steps by id, named "Chapter › step", for "pays off at" and the drafts under review.
 * Read once from the shared walkthrough rows.
 */
export async function stepRefs(
  db: Pick<Db, "packWalkthrough">,
  packId: string,
): Promise<Record<string, StepRef>> {
  const rows = await db.packWalkthrough.findMany({ where: { packId }, select: { content: true } });
  const out: Record<string, StepRef> = {};
  for (const r of rows) {
    const c = r.content as unknown as WalkthroughChapter;
    for (const s of c.steps)
      out[s.id] = { chapter: c.id, step: s.id, title: `${c.title} › ${s.title}` };
  }
  return out;
}

/** Accepted builds the runner has not written to the library yet, for "on its way" on the page. */
export const acceptedNotYetPublished = (db: Db, accountId: string, packId?: string) =>
  asAccount(db, accountId, async (tx) => {
    const rows = await tx.proposal.findMany({
      where: {
        accountId,
        status: "APPLIED",
        decidedAt: { gte: new Date(Date.now() - 7 * 86_400_000) },
      },
      select: { ops: true },
    });
    return rows.flatMap((r) => {
      const ops = asBuildsOps(r.ops);
      if (!ops || ops.published || (packId && ops.packId !== packId)) return [];
      const ok = new Set(ops.decision?.accepted ?? []);
      return ops.builds.filter((b) => ok.has(b.key)).map((b) => b.title);
    });
  });
