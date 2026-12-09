// The save watcher (5.2): reads the quest progress FTB Quests keeps in the world and posts what a team
// completed to Questline. Node only. It reads files and makes one HTTPS call; it never touches the
// running game.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { dashUuid, parseTeamProgress, type TeamProgress } from "./progress";

/** The folder holding the team files, from the instance folder, the world folder or the folder itself. */
export function teamsDir(dir: string): string {
  for (const d of [dir, join(dir, "ftbquests"), join(dir, "world", "ftbquests")]) {
    if (existsSync(d) && readdirSync(d).some((f) => f.endsWith(".snbt"))) return d;
  }
  throw new Error(`No FTB Quests progress in ${dir}: expected world/ftbquests/*.snbt.`);
}

export type TeamFile = TeamProgress & { file: string; mtimeMs: number };

/** Every team in the folder. A file that does not parse is skipped, so one bad team never stops the rest. */
export function readTeams(dir: string): TeamFile[] {
  const root = teamsDir(dir);
  return readdirSync(root)
    .filter((f) => f.endsWith(".snbt"))
    .flatMap((f) => {
      const file = join(root, f);
      try {
        return [
          {
            ...parseTeamProgress(readFileSync(file, "utf8")),
            file,
            mtimeMs: statSync(file).mtimeMs,
          },
        ];
      } catch {
        return [];
      }
    });
}

/** A team by its UUID (dashed or not) or by part of its name; undefined unless exactly one matches. */
export function pickTeam(teams: TeamFile[], wanted: string): TeamFile | undefined {
  const w = wanted.trim().toLowerCase();
  if (!w) return undefined;
  const byId = teams.filter((t) => t.uuid === dashUuid(w));
  if (byId.length === 1) return byId[0];
  const byName = teams.filter((t) => t.name.toLowerCase().includes(w));
  return byName.length === 1 ? byName[0] : undefined;
}

export type SyncState = { mtimeMs: number; sent: string };
export type SyncResult =
  | { sent: false; reason: "unchanged" | "missing" }
  | { sent: true; completed: number; marked: number };

/**
 * One look at one team: posts its completed ids when the file changed and the list differs from the last
 * one sent. Throws when the server refuses, so the caller keeps the old state and tries again.
 */
export async function syncOnce(
  opts: { dir: string; team: string; url: string; token: string; fetch?: typeof fetch },
  state: SyncState,
): Promise<SyncResult> {
  const team = pickTeam(readTeams(opts.dir), opts.team);
  if (!team) return { sent: false, reason: "missing" };
  if (team.mtimeMs === state.mtimeMs) return { sent: false, reason: "unchanged" };
  const key = team.completed.join(",");
  if (key === state.sent) {
    state.mtimeMs = team.mtimeMs;
    return { sent: false, reason: "unchanged" };
  }
  const res = await (opts.fetch ?? fetch)(new URL("/api/minecraft/progress", opts.url), {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${opts.token}` },
    body: JSON.stringify({ team: team.uuid, done: team.completed }),
  });
  if (!res.ok) throw new Error(`Questline answered ${res.status}`);
  const body = (await res.json().catch(() => ({}))) as { marked?: number };
  state.mtimeMs = team.mtimeMs;
  state.sent = key;
  return { sent: true, completed: team.completed.length, marked: body.marked ?? 0 };
}
