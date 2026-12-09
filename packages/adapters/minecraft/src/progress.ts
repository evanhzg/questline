// A team's quest progress, read from the files FTB Quests keeps in the world: `world/ftbquests/<team>.snbt`.
// The file's `completed` map holds the id of everything the team finished (quests, and chapters and
// tasks, which share the id space) with the time. Files only: nothing reads the game while it runs.
import { isCompound, parseSnbtCompound } from "./snbt";

export type TeamProgress = {
  /** The team's id, as a dashed UUID. */
  uuid: string;
  /** The team's name in the file, for example "Name#1a2b3c4d" or "TEAM#1a2b3c4d". */
  name: string;
  /** The ids marked completed, upper-case, sorted. Quests are among them; the server keeps those. */
  completed: string[];
  /** How many ids the team has started. */
  started: number;
};

const ID = /^[0-9A-Fa-f]{16}$/;

/** The dashed form of a 32-digit id, or the text unchanged when it is not one. */
export function dashUuid(s: string): string {
  const t = s.toLowerCase();
  return /^[0-9a-f]{32}$/.test(t)
    ? `${t.slice(0, 8)}-${t.slice(8, 12)}-${t.slice(12, 16)}-${t.slice(16, 20)}-${t.slice(20)}`
    : t;
}

export function parseTeamProgress(text: string): TeamProgress {
  const root = parseSnbtCompound(text);
  const keys = (v: unknown) => (isCompound(v) ? Object.keys(v) : []);
  return {
    uuid: dashUuid(typeof root.uuid === "string" ? root.uuid : ""),
    name: typeof root.name === "string" ? root.name : "",
    completed: keys(root.completed)
      .filter((k) => ID.test(k))
      .map((k) => k.toUpperCase())
      .sort(),
    started: keys(root.started).length,
  };
}
