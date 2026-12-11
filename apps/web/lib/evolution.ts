import { z } from "zod";
import type { EvolutionAction, SignalEvidence, SignalKind } from "@questline/planner/evolution";
import type { PendingEvolutionProposal } from "@questline/planner/evolution-store";

const taskOverrides = {
  title: z.string().trim().min(1).max(300).optional(),
  estimateMin: z.number().int().min(5).max(1440).optional(),
  priority: z.number().int().min(-100).max(100).optional(),
};

export const evolutionDecisionInput = z.discriminatedUnion("action", [
  z.object({ action: z.literal("accept"), ...taskOverrides }).strict(),
  z.object({ action: z.literal("add_goal"), ...taskOverrides }).strict(),
  z.object({ action: z.literal("keep_goals"), replan: z.boolean().optional() }).strict(),
  z.object({ action: z.literal("reject"), reason: z.string().trim().max(500).optional() }).strict(),
]);

export type EvolutionDecisionBody = z.infer<typeof evolutionDecisionInput>;

export interface EvolutionView {
  id: string;
  createdAt: string;
  signal: SignalKind;
  title: string;
  reason: string;
  evidence: SignalEvidence;
  action: EvolutionAction;
}

export function toEvolutionView(p: PendingEvolutionProposal): EvolutionView {
  return {
    id: p.id,
    createdAt: p.createdAt.toISOString(),
    signal: p.signal,
    title: p.title,
    reason: p.reason,
    evidence: p.evidence,
    action: p.action,
  };
}
