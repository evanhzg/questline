// The Windows agent (7.5): questline-agent.exe, built by the "Agent release" workflow
// (.github/workflows/agent-release.yml) each time the desktop package's version changes on main, and
// published as a GitHub release of this public repository, like the mod's jar (mod-download.ts).
import { MOD_REPO } from "./mod-download";

export const agentVersion = () => process.env.QUESTLINE_AGENT_VERSION ?? "";
export const agentTag = (version: string) => `agent-v${version}`;
export const AGENT_EXE = "questline-agent.exe";
export const agentExeUrl = (version: string) =>
  `${MOD_REPO}/releases/download/${agentTag(version)}/${AGENT_EXE}`;
