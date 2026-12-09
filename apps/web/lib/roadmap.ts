// The roadmap the progress page shows. It is read from docs/roadmap.json at build time, the same file
// that generates docs/ROADMAP.md and the README block, so the site and the docs cannot disagree.
import data from "../../../docs/roadmap.json";

/** "standby": paused on the owner's call, for example a game that is not on this PC. */
export type StepStatus = "done" | "doing" | "waiting" | "standby" | "planned";
export type Step = {
  kind: "step";
  id: string;
  title: string;
  status: StepStatus;
  note: string;
  /** The model and effort the task is run with, from the task table. Absent until it is scheduled. */
  model?: string;
  effort?: string;
  /** The release that finished it, when it is not the task id plus .0 (a task finished late). */
  release?: string;
};
/** The release of a done step: its own, or the task id plus .0. */
export const releaseOf = (s: Step): string | null =>
  s.status === "done" ? (s.release ?? `${s.id}.0`) : null;
export type Line = {
  kind: "line";
  level: "minor" | "major";
  label: string;
  state: "reached" | "pending";
};
export type Phase = {
  id: string;
  name: string;
  weeks: string;
  blurb: string;
  items: (Step | Line)[];
};
export type Roadmap = { updated: string; phases: Phase[] };

export const roadmap = data as Roadmap;

export const steps = (p: Phase) => p.items.filter((i): i is Step => i.kind === "step");
export const doneCount = (p: Phase) => steps(p).filter((s) => s.status === "done").length;
/** The phase's gate: its last major line. P7 has none. */
export const gateOf = (p: Phase) =>
  p.items.filter((i): i is Line => i.kind === "line" && i.level === "major").at(-1);

/**
 * The phase to point at. One with work under way comes first ("Now"). Between phases, when the last
 * one is finished and the next has not started, it is the first unfinished phase ("Next"). Steps on
 * standby do not count: a phase with only those left steps aside for the next one.
 */
export function currentPhase(r: Roadmap): { phase: Phase; started: boolean } | null {
  const unfinished = (p: Phase) =>
    steps(p).some((s) => s.status !== "done" && s.status !== "standby");
  const active = r.phases.find(
    (p) => unfinished(p) && steps(p).some((s) => s.status !== "planned" && s.status !== "standby"),
  );
  if (active) return { phase: active, started: true };
  const next = r.phases.find(unfinished);
  return next ? { phase: next, started: false } : null;
}

export function totals(r: Roadmap) {
  return {
    done: r.phases.reduce((n, p) => n + doneCount(p), 0),
    total: r.phases.reduce((n, p) => n + steps(p).length, 0),
  };
}

/** A phase as the phase buttons show it: all done, under way, paused on standby, or not started. */
export type PhaseStatus = "done" | "doing" | "standby" | "planned";
export function phaseStatus(p: Phase): PhaseStatus {
  const all = steps(p);
  if (all.every((s) => s.status === "done")) return "done";
  if (all.some((s) => s.status === "doing" || s.status === "waiting")) return "doing";
  const started = all.some((s) => s.status === "done");
  if (all.some((s) => s.status === "standby")) return started ? "standby" : "planned";
  return started ? "doing" : "planned";
}

/** "Opus 5.5, high", or just the model when the task has no effort ("owner" has none). */
export const howOf = (s: Step): string | null => {
  if (!s.model) return null;
  return s.effort && s.effort !== "n/a" ? `${s.model}, ${s.effort}` : s.model;
};
