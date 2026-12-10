/**
 * The model routing table from docs/PLAN.md ("Model routing"). Every job pins its model and effort:
 * the plan is Pro, so a job never falls through to a default model (Fable can bill usage credits).
 */

export const MODELS = {
  haiku: "claude-haiku-5-5",
  sonnet: "claude-sonnet-5-5",
  opus: "claude-opus-5-5",
} as const;
export type ClaudeModel = (typeof MODELS)[keyof typeof MODELS];

/** Questline effort 1 to 4. `max` is never used. */
export type Effort = "low" | "medium" | "high" | "xhigh";

export type Route =
  | { provider: "claude"; model: ClaudeModel; effort: Effort }
  /** Antigravity CLI (`agy -p`) on the Google AI Pro plan; its own default model. */
  | { provider: "gemini"; effort: Effort }
  /** No AI: the job's rules-only fallback. */
  | { provider: "rules" }
  /** Hold the job until the window resets or the owner decides. */
  | { provider: "wait" };

/**
 * When Claude is tight the governor serves answers first, then tonight's plan, then debriefs, then
 * research. Heavy jobs run at night. The order here is the queue priority (lower first).
 */
export const JOB_CLASSES = ["interactive", "plan", "debrief", "research", "heavy"] as const;
export type JobClass = (typeof JOB_CLASSES)[number];
export const priorityOf = (c: JobClass) => JOB_CLASSES.indexOf(c);

/** Interactive jobs spend the on-demand share of the week; everything else the scheduled share. */
export const WEEK_SHARE_PCT = { interactive: 5, scheduled: 15 } as const;
export const shareOf = (c: JobClass): keyof typeof WEEK_SHARE_PCT =>
  c === "interactive" ? "interactive" : "scheduled";

export interface JobRoute {
  job: string;
  class: JobClass;
  normal: Route;
  lean: Route;
  paused: Route;
  /** Always waits for the owner's OK, whatever the estimate. */
  alwaysAsk?: boolean;
}

const claude = (model: keyof typeof MODELS, effort: Effort): Route => ({
  provider: "claude",
  model: MODELS[model],
  effort,
});
const gemini = (effort: Effort): Route => ({ provider: "gemini", effort });
const RULES: Route = { provider: "rules" };
const WAIT: Route = { provider: "wait" };

/**
 * Normal, lean and paused routes per job. "Paused" is the plan's "Claude paused" mode: Gemini takes
 * answers on demand and research, the planner packs the day without AI goals, heavy jobs wait.
 * Escalations ("on your request") come with the jobs that use them.
 */
const row = (
  job: string,
  c: JobClass,
  normal: Route,
  lean: Route,
  paused: Route,
  alwaysAsk = false,
): [string, JobRoute] => [job, { job, class: c, normal, lean, paused, alwaysAsk }];

// prettier-ignore
export const ROUTES: Record<string, JobRoute> = Object.fromEntries([
  //   job                   class          normal                     lean                       paused
  // Phase 0 gate: reads the profile through MCP and returns a structured summary.
  row("ping",               "interactive", claude("haiku", "low"),    claude("haiku", "low"),    RULES),
  row("quick_add",          "interactive", claude("haiku", "low"),    claude("haiku", "low"),    gemini("low")),
  row("ask",                "interactive", claude("haiku", "low"),    claude("haiku", "low"),    gemini("low")),
  row("ai_comment",         "interactive", claude("sonnet", "low"),   claude("haiku", "low"),    gemini("low")),
  row("coach_chat",         "interactive", claude("sonnet", "medium"), claude("haiku", "medium"), gemini("medium")),
  row("nightly_plan",       "plan",        claude("sonnet", "high"),  claude("sonnet", "medium"), RULES),
  row("session_debrief",    "debrief",     claude("haiku", "medium"), RULES,                     RULES),
  row("research",           "research",    gemini("medium"),          gemini("medium"),          gemini("medium")),
  // 5.5: quest-book translation, a batch at a time; Gemini first like the rest, and it waits when the budget is lean.
  row("translate",          "research",    claude("haiku", "low"),    WAIT,                      WAIT),
  // 5.6: notes on the default walkthrough, a few steps at a time; they need more care than a translation.
  row("walkthrough",        "research",    claude("sonnet", "medium"), WAIT,                     WAIT),
  // 5.8: drafts for the builds library, a chapter at a time; the owner reviews each one.
  row("builds",             "research",    claude("sonnet", "medium"), WAIT,                     WAIT),
  // 5.10: your tailored walkthrough, when your game moved, at most every 2 hours; applied at once, undoable.
  row("tailor",             "research",    claude("sonnet", "medium"), WAIT,                     WAIT),
  // 5.12: a 3D model for a build with none, one build at a time; checked, then the owner reviews it.
  row("structure",          "research",    claude("sonnet", "medium"), WAIT,                     WAIT),
  row("weekly_review",      "heavy",       claude("opus", "high"),    claude("sonnet", "high"),  WAIT),
  // In lean mode the plan asks: Sonnet now, or Opus after the reset. alwaysAsk covers that.
  row("master_walkthrough", "heavy",       claude("opus", "high"),    claude("sonnet", "high"),  WAIT, true),
  row("pack_maintenance",   "heavy",       claude("opus", "medium"),  WAIT,                      WAIT),
]);
