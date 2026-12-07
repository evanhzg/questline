// PreToolUse hook for agy (Gemini). The runner installs it for each run and removes it afterwards.
// It allows only: the job's Questline MCP tools, agy reading those tools' description files, and
// `finish` (how agy returns the structured result). Everything else (shell, files, web) is denied.
// The tool calls' shape was checked against agy 1.5.24 on the VPS.
// Usage: node agy-gate.cjs <tool,tool,...> <description folder>
"use strict";
const fs = require("node:fs");
const path = require("node:path");

const allowed = new Set((process.argv[2] || "").split(",").filter(Boolean));
const descDir = path.resolve(process.argv[3] || "/nonexistent");

function decide(call) {
  const a = (call && call.args) || {};
  if (call.name === "finish") return null;
  if (call.name === "call_mcp_tool") {
    if (a.ServerName === "questline" && allowed.has(a.ToolName)) return null;
    return `only these Questline tools: ${[...allowed].join(", ") || "none"}`;
  }
  if (call.name === "read_file" && typeof a.Path === "string") {
    const p = path.resolve(a.Path);
    if (
      path.dirname(p) === descDir &&
      allowed.has(path.basename(p, ".json")) &&
      p.endsWith(".json")
    )
      return null;
  }
  return `the tool "${call.name}" is not available to Questline jobs`;
}

let call = {};
try {
  call = JSON.parse(fs.readFileSync(0, "utf8")).toolCall || {};
} catch {
  // unreadable input: deny below
}
const reason = call.name ? decide(call) : "unreadable tool call";
if (reason) process.stderr.write(`questline gate denied ${call.name || "?"}: ${reason}\n`);
process.stdout.write(JSON.stringify(reason ? { decision: "deny", reason } : { decision: "allow" }));
