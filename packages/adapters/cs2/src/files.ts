// Which demo files the agent reads (6.2), from their names alone:
//   FACEIT, downloaded from the match room: 1-<match uuid>-1-1.dem.gz (or .dem.zst, or .dem)
//   CS2's own, saved by Download in the game's Watch tab: match730_<digits>_<digits>_<digits>.dem
// Any other demo (a POV recording, a pro match, a file still downloading) is left alone.

export type DemoSource = "faceit" | "valve";
export type Packing = "none" | "gzip" | "zstd";

export interface DemoFile {
  source: DemoSource;
  /** FACEIT's match id, or the replay's name without its extension. */
  sourceId: string;
  packing: Packing;
}

const FACEIT_NAME =
  /^(1-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:-(\d+)-(\d+))?\.dem(\.gz|\.zst)?$/i;
const VALVE_NAME = /^(match730_\d{5,30}_\d{1,20}_\d{1,10})\.dem$/i;

/** What a file is, from its name; null when the agent leaves it alone. */
export function demoFile(fileName: string): DemoFile | null {
  const f = FACEIT_NAME.exec(fileName);
  if (f) {
    // FACEIT's matchmaking plays one map; a later map of a series is left alone.
    if (f[3] !== undefined && f[3] !== "1") return null;
    const ext = (f[4] ?? "").toLowerCase();
    return {
      source: "faceit",
      sourceId: f[1]!.toLowerCase(),
      packing: ext === ".gz" ? "gzip" : ext === ".zst" ? "zstd" : "none",
    };
  }
  const v = VALVE_NAME.exec(fileName);
  if (v) return { source: "valve", sourceId: v[1]!.toLowerCase(), packing: "none" };
  return null;
}
