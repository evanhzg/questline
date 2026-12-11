import { readFileSync } from "node:fs";
import path from "node:path";
import type { NextConfig } from "next";

const root = path.join(import.meta.dirname, "../..");
// The release the site shows: the root package's version, which matches the newest CHANGELOG entry
// (lib/version.test.ts checks it). Package versions only move with the tasks that touch them.
const release = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")).version as string;
// The Windows agent the PC-mode download offers (7.5): the desktop package's version, as the "Agent
// release" workflow tags it.
const agent = JSON.parse(readFileSync(path.join(root, "desktop/package.json"), "utf8"))
  .version as string;
// The Questline Link jar the download page offers (5.16.1): the mod's own version and game, read from
// its gradle.properties, the file its build and the release workflow read too.
const modProps = Object.fromEntries(
  readFileSync(path.join(root, "mods/questline-link/gradle.properties"), "utf8")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#") && l.includes("="))
    .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]),
);

const config: NextConfig = {
  transpilePackages: [
    "@questline/db",
    "@questline/ai",
    "@questline/mw4",
    "@questline/gta6",
    "@questline/minecraft",
    "@questline/planner",
  ],
  serverExternalPackages: ["pg"],
  turbopack: { root },
  env: {
    QUESTLINE_RELEASE: release,
    QUESTLINE_MOD_VERSION: modProps.mod_version ?? "",
    QUESTLINE_AGENT_VERSION: agent,
    QUESTLINE_MOD_MINECRAFT: modProps.minecraft_version ?? "",
    QUESTLINE_MOD_NEOFORGE: modProps.neo_version ?? "",
  },
};

export default config;
