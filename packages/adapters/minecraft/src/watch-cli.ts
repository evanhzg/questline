// Watches a Minecraft server's quest progress. From the repository root:
//   pnpm --filter @questline/minecraft quests:watch --world <server or world folder> --list
//   QUESTLINE_TOKEN=qld_... pnpm --filter @questline/minecraft quests:watch --world <folder> --team <uuid or name> --url https://questline.example.com [--interval 30] [--once]
// The token comes from the environment, never the command line, so it is not in the process list.
// Reads files only; makes one HTTPS call when a team's completed quests change.
import { resolve } from "node:path";
import { readTeams, syncOnce, type SyncState } from "./watch";

function arg(name: string): string | undefined {
  const args = process.argv.slice(2);
  const at = args.indexOf(`--${name}`);
  if (at >= 0) return args[at + 1];
  return args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
}
const flag = (name: string) => process.argv.includes(`--${name}`);

const worldArg = arg("world");
if (!worldArg) {
  console.error("Give the server's or world's folder: --world <path>");
  process.exit(2);
}
const dir = resolve(process.env.INIT_CWD ?? process.cwd(), worldArg);

if (flag("list")) {
  for (const t of readTeams(dir).sort((a, b) => b.completed.length - a.completed.length))
    console.log(`${t.uuid}  ${t.name || "(no name)"}  ${t.completed.length} completed`);
  process.exit(0);
}

const team = arg("team");
const url = arg("url") ?? process.env.QUESTLINE_URL;
const token = process.env.QUESTLINE_TOKEN;
if (!team || !url || !token) {
  console.error(
    "Needs --team <uuid or name>, --url (or QUESTLINE_URL) and QUESTLINE_TOKEN in the environment.",
  );
  process.exit(2);
}
const everyMs = Math.max(5, Number(arg("interval") ?? 30)) * 1000;
const state: SyncState = { mtimeMs: 0, sent: "" };

async function tick() {
  try {
    const r = await syncOnce({ dir, team: team!, url: url!, token: token! }, state);
    if (r.sent)
      console.log(
        `${new Date().toISOString()} sent ${r.completed} completed, ${r.marked} newly marked`,
      );
    else if (r.reason === "missing")
      console.error(`${new Date().toISOString()} no single team matches "${team}"`);
  } catch (e) {
    console.error(`${new Date().toISOString()} ${(e as Error).message}; trying again`);
  }
}
await tick();
if (!flag("once")) setInterval(() => void tick(), everyMs);
