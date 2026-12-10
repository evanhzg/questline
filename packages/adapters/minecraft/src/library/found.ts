// The library's 3D models (5.11.2), by build key: a structure from an open-source project when one fits
// (`found/`, credited in each file and in found/NOTICE.md), else the one Questline draws (models.ts),
// else the build's parts in a row. Reads the files next to it: for the CLI and tests, not the website.
import { readdirSync, readFileSync } from "node:fs";
import { checkStructure, type Structure } from "../structure";
import { CLASSICS } from "./classics";
import { autoModel, MODEL_KEYS, modelFor } from "./models";

const DIR = new URL("./found/", import.meta.url);

/** The names of the files in found/, without ".json". */
export const FOUND = readdirSync(DIR)
  .filter((f) => f.endsWith(".json"))
  .map((f) => f.slice(0, -5))
  .sort();

/** A file from found/, checked. Throws when it is missing or does not pass, as a broken file is a bug. */
export function foundModel(name: string): Structure {
  const r = checkStructure(JSON.parse(readFileSync(new URL(`${name}.json`, DIR), "utf8")));
  if ("error" in r) throw new Error(`found/${name}.json: ${r.error}`);
  if (!r.structure.credit) throw new Error(`found/${name}.json: no credit`);
  return r.structure;
}

export type LibraryModel = { structure: Structure; how: "found" | "drawn" | "auto" };

/** A build's model, the best there is; null when it has no machine that is a block. */
export function libraryModel(
  key: string,
  parts: { item: string; count: number }[],
  isBlock: (id: string) => boolean,
): LibraryModel | null {
  if (FOUND.includes(key)) return { structure: foundModel(key), how: "found" };
  const drawn = modelFor(key);
  if (drawn) return { structure: drawn, how: "drawn" };
  const auto = autoModel(parts, isBlock);
  return auto ? { structure: auto, how: "auto" } : null;
}

/**
 * True when Questline has a real or drawn model for a build (a found file, a drawn model or a classic):
 * the AI's models (5.12) are only for builds with none, or with their machines in a row.
 */
export const questlineDraws = (key: string) =>
  FOUND.includes(key) || MODEL_KEYS.includes(key) || CLASSICS.some((c) => c.key === key);
