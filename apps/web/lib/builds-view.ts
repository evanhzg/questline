// The builds page's pure helpers (5.8): kind names, search, links to the walkthrough. No database and
// no server code here: the page's client component imports this file.
import type { BuildKind } from "@questline/minecraft";

/** In the order the filter shows them. Typed against BuildKind, so a new kind fails here until named. */
export const KIND_LABEL: Record<BuildKind, string> = {
  farm: "Farm",
  processing: "Processing",
  autocrafting: "Auto-crafting",
  storage: "Storage",
  power: "Power",
  other: "Other",
};
const KIND_LABEL_FR: Record<BuildKind, string> = {
  farm: "Ferme",
  processing: "Traitement",
  autocrafting: "Auto-craft",
  storage: "Stockage",
  power: "Énergie",
  other: "Autre",
};
export const kindLabel = (kind: BuildKind, lang: "en" | "fr" = "en") =>
  lang === "fr" ? KIND_LABEL_FR[kind] : KIND_LABEL[kind];
export const KINDS = Object.keys(KIND_LABEL) as BuildKind[];

/** A walkthrough step a build points at: its chapter, its id and what to call it. */
export type StepRef = { chapter: string; step: string; title: string };

/** The walkthrough opened at a step. */
export const stepHref = (step: string, baseHref = "/atmons") =>
  `${baseHref}/walkthrough?step=${encodeURIComponent(step)}`;

/** A build in the library, from the walkthrough. */
export const buildHref = (key: string, baseHref = "/atmons") =>
  `${baseHref}/builds#${encodeURIComponent(key)}`;

/** A build's page, with its 3D model (5.11). */
export const modelHref = (key: string, baseHref = "/atmons") =>
  `${baseHref}/builds/${encodeURIComponent(key)}`;

/** Every word of the search is in the build's title, summary, steps or part names. */
export function buildMatches(
  b: { title: string; summary: string; steps: string[] },
  names: string[],
  query: string,
): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = [b.title, b.summary, ...b.steps, ...names].join("\n").toLowerCase();
  return words.every((w) => hay.includes(w));
}

/** A build coming up on your route (5.17.1): how many steps away it pays off (0: the step you are on). */
export type UpcomingBuild = { key: string; away: number };

/**
 * The builds of your next steps, in route order: the first `limit` builds of the steps not done yet
 * that count (not optional). `away` counts those steps from the one you are on.
 */
export function upcomingBuilds(
  chapters: { steps: { id: string; quests: string[]; optional?: boolean }[] }[],
  done: ReadonlySet<string>,
  buildsByStep: ReadonlyMap<string, readonly string[]>,
  limit = 3,
): UpcomingBuild[] {
  const out: UpcomingBuild[] = [];
  let away = 0;
  for (const c of chapters)
    for (const s of c.steps) {
      if (s.optional || (s.quests.length > 0 && s.quests.every((q) => done.has(q)))) continue;
      for (const key of buildsByStep.get(s.id) ?? []) {
        out.push({ key, away });
        if (out.length >= limit) return out;
      }
      away++;
    }
  return out;
}
