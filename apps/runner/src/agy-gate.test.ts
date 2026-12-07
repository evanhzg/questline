import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { AGENTS_DIR } from "./jobs";

const DESC = "/home/q/.gemini/antigravity-cli/mcp/questline";

/** Runs the gate as agy does: the hook input on stdin, the decision on stdout. */
const gate = (toolCall: unknown, tools = "get_profile,list_tasks") => {
  const r = spawnSync(process.execPath, [join(AGENTS_DIR, "agy-gate.cjs"), tools, DESC], {
    input: JSON.stringify({ hookEventName: "PreToolUse", stepIdx: 3, toolCall }),
    encoding: "utf8",
  });
  return JSON.parse(r.stdout).decision as string;
};
const mcp = (ServerName: string, ToolName: string) => ({
  name: "call_mcp_tool",
  args: { Arguments: {}, ServerName, ToolName },
});

// Tool calls as agy 1.5.24 sent them to the hook on the VPS.
describe("agy gate", () => {
  it("allows the job's Questline tools, their descriptions, and finish", () => {
    expect(gate(mcp("questline", "get_profile"))).toBe("allow");
    expect(gate(mcp("questline", "list_tasks"))).toBe("allow");
    expect(gate({ name: "read_file", args: { Path: `${DESC}/list_tasks.json` } })).toBe("allow");
    expect(gate({ name: "finish", args: { openTasks: 1 } })).toBe("allow");
  });

  it("denies everything else", () => {
    expect(gate(mcp("questline", "propose_tasks"))).toBe("deny");
    expect(gate(mcp("other", "get_profile"))).toBe("deny");
    expect(gate(mcp("questline", "get_profile"), "-")).toBe("deny");
    expect(
      gate({ name: "run_command", args: { CommandLine: "cat /etc/questline/questline.env" } }),
    ).toBe("deny");
    expect(gate({ name: "read_file", args: { Path: "/etc/questline/questline.env" } })).toBe(
      "deny",
    );
    expect(gate({ name: "read_file", args: { Path: `${DESC}/../../settings.json` } })).toBe("deny");
    expect(gate({ name: "read_file", args: { Path: `${DESC}/propose_tasks.json` } })).toBe("deny");
    expect(gate({ name: "write_to_file", args: {} })).toBe("deny");
    expect(gate({})).toBe("deny");
  });
});
