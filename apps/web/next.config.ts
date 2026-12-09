import { readFileSync } from "node:fs";
import path from "node:path";
import type { NextConfig } from "next";

const root = path.join(import.meta.dirname, "../..");
// The release the site shows: the root package's version, which matches the newest CHANGELOG entry
// (lib/version.test.ts checks it). Package versions only move with the tasks that touch them.
const release = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")).version as string;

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
  env: { QUESTLINE_RELEASE: release },
};

export default config;
