// Builds questline-agent.exe (7.5): the desktop agent's AI runner as a Node single executable.
//   node scripts/build-exe.mjs [--node <node.exe>]
// On Windows (the "Agent release" workflow) the running node.exe becomes the program. From WSL, pass
// the Windows node.exe: the SEA blob must come from the same Node as the program it goes into.
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  rmSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const here = dirname(dirname(fileURLToPath(import.meta.url)));
const out = join(here, "dist");
const arg = (name) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const node = arg("--node") ?? process.execPath;
const version = JSON.parse(readFileSync(join(here, "package.json"), "utf8")).version;
mkdirSync(out, { recursive: true });

// 1. One CommonJS file with everything it imports.
await build({
  entryPoints: [join(here, "src/exe.ts")],
  outfile: join(out, "agent.cjs"),
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node22",
  define: { AGENT_VERSION: JSON.stringify(version), "import.meta.dirname": "__dirname" },
  logLevel: "warning",
});

// 2. The runner's job prompts, schemas and agy's gate, as one asset.
const agents = join(here, "../apps/runner/agents");
const files = {};
const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else files[relative(agents, p).split("\\").join("/")] = readFileSync(p, "utf8");
  }
};
walk(agents);
writeFileSync(join(out, "agents.json"), JSON.stringify(files));

// 3. The blob, from the Node that becomes the program, then into a copy of it.
writeFileSync(
  join(out, "sea-config.json"),
  JSON.stringify({
    main: "agent.cjs",
    output: "sea-prep.blob",
    disableExperimentalSEAWarning: true,
    assets: { "agents.json": "agents.json" },
  }),
);
execFileSync(node, ["--experimental-sea-config", "sea-config.json"], {
  cwd: out,
  stdio: "inherit",
});
const exe = join(out, "questline-agent.exe");
rmSync(exe, { force: true });
copyFileSync(node, exe);
chmodSync(exe, 0o755); // node.exe may be read-only, and postject writes into the copy
execFileSync(
  process.execPath,
  [
    join(here, "node_modules/postject/dist/cli.js"),
    exe,
    "NODE_SEA_BLOB",
    join(out, "sea-prep.blob"),
    "--sentinel-fuse",
    "NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2",
  ],
  { stdio: "inherit" },
);
console.log(`Built ${relative(process.cwd(), exe)} (${version}).`);
