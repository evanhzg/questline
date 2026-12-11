// The autonomy levels (7.1), apart from the gate so a page can show them: nothing here reads the database.

export type Level = 0 | 1 | 2 | 3;

export const LEVELS: readonly { level: Level; name: string; does: string }[] = [
  { level: 0, name: "Observe", does: "Reads and comments; nothing changes" },
  { level: 1, name: "Suggest", does: "Every change waits for you" },
  { level: 2, name: "Assist", does: "Estimates, goals and subtasks apply, with Undo" },
  { level: 3, name: "Autopilot", does: "Everything applies, within the daily budget" },
];

/** L3's change budget: changes the AI may apply on its own in one area in 24 hours. */
export const DEFAULT_BUDGET = 20;
export const BUDGET_MAX = 100;
