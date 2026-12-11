import { readFile } from "node:fs/promises";
import { join } from "node:path";

/** The agent workspace shipped with the runner: house rules, a prompt per job, a schema per result. */
/**
 * The job prompts, schemas and agy's gate. The Windows agent (7.5) unpacks its copy and names it in
 * QUESTLINE_AGENTS_DIR; bundled, it has no folder of its own.
 */
export const agentsDir = () =>
  process.env.QUESTLINE_AGENTS_DIR || join(import.meta.dirname ?? ".", "..", "agents");
/** The folder as the runner sees it at start. Use agentsDir() where the Windows agent may set it later. */
export const AGENTS_DIR = agentsDir();

/** What the runner needs to start a job. Its model and effort come from the routing table in @questline/ai. */
export interface JobSpec {
  job: string;
  /** MCP tools the job may call, without the `mcp__questline__` prefix. */
  mcpTools: string[];
  /** Built-in Claude Code tools, such as WebSearch. None by default. */
  builtinTools: string[];
  /** Has a JSON schema in agents/schemas/<job>.json. */
  structured: boolean;
  maxTurns: number;
  /** A cap passed to `--max-budget-usd`: list prices, as a runaway guard, not a bill. */
  maxBudgetUsd: number;
  timeoutMs: number;
}

/** Jobs the runner can run today. The other routing-table jobs arrive with their phases. */
export const JOBS: Record<string, JobSpec> = {
  ping: {
    job: "ping",
    mcpTools: ["get_profile", "list_tasks"],
    builtinTools: [],
    structured: true,
    maxTurns: 6,
    maxBudgetUsd: 0.25,
    timeoutMs: 3 * 60_000,
  },
  // 3.4: the nightly AI goal pass, queued after the 03:00 re-plan with { day }.
  nightly_plan: {
    job: "nightly_plan",
    mcpTools: ["get_schedule", "get_progress", "list_tasks", "set_block_goals"],
    builtinTools: [],
    structured: true,
    maxTurns: 12,
    maxBudgetUsd: 1,
    timeoutMs: 10 * 60_000,
  },
  // 5.3: a question typed in game with `/ql ask`, answered in chat. Reads only; changes nothing.
  ask: {
    job: "ask",
    mcpTools: ["get_profile", "get_progress"],
    builtinTools: [],
    structured: true,
    maxTurns: 6,
    maxBudgetUsd: 0.25,
    timeoutMs: 3 * 60_000,
  },
  // 5.5: the quest book translated, a batch at a time, queued by the runner itself (translate.ts). No tools.
  translate: {
    job: "translate",
    mcpTools: [],
    builtinTools: [],
    structured: true,
    maxTurns: 3,
    maxBudgetUsd: 0.5,
    timeoutMs: 5 * 60_000,
  },
  // 5.6: notes on the default walkthrough, a few steps of a chapter at a time, queued by the runner
  // itself (walkthrough.ts) and checked before they are kept. No tools.
  walkthrough: {
    job: "walkthrough",
    mcpTools: [],
    builtinTools: [],
    structured: true,
    maxTurns: 3,
    maxBudgetUsd: 1,
    timeoutMs: 8 * 60_000,
  },
  // 5.8: drafts for the builds library, a walkthrough chapter at a time, queued by the runner itself
  // (builds.ts), checked, then reviewed by the owner on /atmons/builds. No tools.
  builds: {
    job: "builds",
    mcpTools: [],
    builtinTools: [],
    structured: true,
    maxTurns: 3,
    maxBudgetUsd: 1,
    timeoutMs: 8 * 60_000,
  },
  // 5.10: the owner's tailored walkthrough: skip, move, add and note steps for the next ones, queued by
  // the runner itself (tailor.ts) when the game moved, checked, then applied at once (L2). No tools.
  tailor: {
    job: "tailor",
    mcpTools: [],
    builtinTools: [],
    structured: true,
    maxTurns: 3,
    maxBudgetUsd: 1,
    timeoutMs: 8 * 60_000,
  },
  // 5.12: a 3D model for one library build with none (or only its machines in a row), queued by the
  // runner itself (ai-structures.ts), checked against the block list and size limits, then reviewed by
  // the owner on the build's page. No tools.
  structure: {
    job: "structure",
    mcpTools: [],
    builtinTools: [],
    structured: true,
    maxTurns: 3,
    maxBudgetUsd: 1,
    timeoutMs: 10 * 60_000,
  },
};

export async function loadJob(spec: JobSpec, input: unknown) {
  let prompt = await readFile(join(agentsDir(), "jobs", `${spec.job}.md`), "utf8");
  if (input && typeof input === "object" && Object.keys(input).length > 0) {
    prompt += `\nInput:\n\n\`\`\`json\n${JSON.stringify(input, null, 2)}\n\`\`\`\n`;
  }
  const schema = spec.structured
    ? await readFile(join(agentsDir(), "schemas", `${spec.job}.json`), "utf8")
    : null;
  return { prompt, schema };
}
