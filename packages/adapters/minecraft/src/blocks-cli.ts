// How the pack's blocks look, for the builds in 3D (5.11.2), moved as one file: read them where the pack
// is (a PC), load them where the database is (the server), without copying a gigabyte of mods across.
//   Read:  pnpm --filter @questline/minecraft blocks:import --dir <pack folder> [--assets <client jar>]... --out blocks.json.gz
//   Load:  pnpm --filter @questline/minecraft blocks:import --from blocks.json.gz
// Loading replaces the current pack's block looks and textures; `quests:import` does the same from
// the pack's own files when it can read them.
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import type { BlockLook } from "./blocks";

function arg(name: string): string | undefined {
  const args = process.argv.slice(2);
  const at = args.indexOf(`--${name}`);
  if (at >= 0) return args[at + 1];
  return args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
}

// pnpm runs this in the package's folder; a relative path is the caller's.
const here = (p: string) => resolve(process.env.INIT_CWD ?? process.cwd(), p);

type Bundle = { format: 1; blocks: [string, BlockLook][]; textures: [string, string][] };

const from = arg("from");
const dir = arg("dir");
if (dir) {
  const out = arg("out");
  if (!out) {
    console.error("Give the file to write: --out blocks.json.gz");
    process.exit(2);
  }
  const { assetSources, readBlockLooks } = await import("./block-files");
  const assets = process.argv
    .slice(2)
    .flatMap((a, i, all) =>
      a === "--assets" ? [all[i + 1] ?? ""] : a.startsWith("--assets=") ? [a.slice(9)] : [],
    )
    .map(here);
  const bx = readBlockLooks(assetSources(here(dir), assets));
  const bundle: Bundle = {
    format: 1,
    blocks: [...bx.blocks],
    textures: [...bx.textures].map(([p, png]) => [p, png.toString("base64")]),
  };
  const gz = gzipSync(JSON.stringify(bundle));
  writeFileSync(here(out), gz);
  console.log(
    `${bx.blocks.size} looks and ${bx.textures.size} textures from ${bx.read} sources` +
      `${bx.unread ? ` (${bx.unread} unread)` : ""}: ${(gz.length / 1e6).toFixed(1)} MB in ${here(out)}.`,
  );
} else if (from) {
  const bundle = JSON.parse(gunzipSync(readFileSync(here(from))).toString("utf8")) as Bundle;
  if (bundle.format !== 1) throw new Error("not a blocks bundle");
  const { createDb } = await import("@questline/db");
  const { currentPack } = await import("./load");
  const { mcPack, MC_PACK_KEYS } = await import("./packs");
  const { importBlocks } = await import("./structures-store");
  const packKey = arg("pack") ?? "atmons";
  if (!mcPack(packKey)) {
    console.error(`Unknown --pack "${packKey}". Choose one of: ${MC_PACK_KEYS.join(", ")}`);
    process.exit(2);
  }
  // The owner connection: the app role may only read game data.
  const db = createDb(process.env.DATABASE_URL);
  try {
    const pack = await currentPack(db, packKey);
    if (!pack)
      throw new Error(`no pack loaded for ${packKey}: run quests:import --pack ${packKey} first`);
    const n = await importBlocks(db, pack.id, {
      blocks: new Map(bundle.blocks),
      textures: new Map(bundle.textures.map(([p, b]) => [p, Buffer.from(b, "base64")])),
    });
    console.log(
      `Pack ${packKey}@${pack.version}: ${n.blocks} block looks and ${n.textures} textures loaded.`,
    );
  } finally {
    await db.$disconnect();
  }
} else {
  console.error("Read a pack with --dir <folder> --out <file>, or load a file with --from <file>.");
  process.exit(2);
}
