// Navigation tree and helpers (5.17): supports nested groups (group -> sub-group -> page) with
// icons at every level and single-open accordion state among sibling sub-groups.
//
// 5.17.1: Minecraft is one entry. Its packs and their sections (walkthrough, builds, quest book, mod)
// are chosen on the Minecraft pages themselves, in the pack bar and the section tiles (McHeader).
import { MC_PACKS } from "@questline/minecraft";
import { GAMES } from "@questline/planner/prefs";
import type { IconName } from "@/components/Icon";

/** `preview`: a screen with example data, ahead of the roadmap phase that builds it. */
export type NavPage = {
  href: string;
  /** Extra paths that also highlight this page (e.g. /atmons/download for /minecraft/mod). */
  also?: string[];
  /** Whole areas this page stands for: any path under one of them highlights it (5.17.1). */
  prefixes?: string[];
  label: string;
  icon: IconName;
  preview?: boolean;
};

/** A dropdown of pages and/or sub-groups under one heading. */
export type NavGroup = {
  group: string;
  label: string;
  icon: IconName;
  items: NavEntry[];
};

export type NavEntry = NavPage | NavGroup;

/** The Minecraft entry: it opens the walkthrough of your first pack shown (app/minecraft/page.tsx). */
export const MINECRAFT_HREF = "/minecraft";

export const ENTRIES: NavEntry[] = [
  { href: "/", label: "Home", icon: "home" },
  { href: "/todo", label: "Quests", icon: "quests" },
  { href: "/gta6", label: "GTA 6", icon: "gta6" },
  { href: "/camos", label: "Camos", icon: "camos" },
  {
    href: MINECRAFT_HREF,
    label: "Minecraft",
    icon: "minecraft",
    prefixes: [
      "/minecraft",
      "/atmons",
      ...MC_PACKS.filter((p) => p.key !== "atmons").map((p) => p.href),
    ],
  },
  { href: "/planner", label: "Planner", icon: "planner" },
  { href: "/ledger", label: "Ledger", icon: "ledger" },
  { href: "/coach", label: "Coach", icon: "coach", preview: true },
  { href: "/progress", label: "Roadmap", icon: "roadmap" },
  { href: "/friends", label: "Friends", icon: "friends", preview: true },
  { href: "/settings", label: "Settings", icon: "settings", preview: true },
];

export const isGroup = (e: NavEntry): e is NavGroup => "group" in e;

/** Flattens every leaf page under a group (including pages inside sub-groups). */
export function allPages(g: NavGroup): NavPage[] {
  return g.items.flatMap((item) => (isGroup(item) ? allPages(item) : [item]));
}

/** Whether a single page is the current screen (including /builds/<key> under Builds). */
export function isCurrentPage(p: NavPage, path: string): boolean {
  if (path === p.href) return true;
  if (p.also?.includes(path)) return true;
  if (p.href.endsWith("/builds") && path.startsWith(`${p.href}/`)) return true;
  if (p.prefixes?.some((a) => path === a || path.startsWith(`${a}/`))) return true;
  return false;
}

/** Whether a path sits anywhere inside a group (its direct pages or any sub-group). */
export function inGroup(g: NavGroup, path: string): boolean {
  return allPages(g).some(
    (p) =>
      path === p.href ||
      path.startsWith(`${p.href}/`) ||
      (p.also?.some((a) => path === a || path.startsWith(`${a}/`)) ?? false),
  );
}

/** The direct child sub-group containing `path`, or null if none does. */
export function activeSubGroup(g: NavGroup, path: string): string | null {
  for (const item of g.items) {
    if (isGroup(item) && inGroup(item, path)) return item.group;
  }
  return null;
}

/** Accordion toggle: at most one sibling sub-group stays open at a time. */
export function toggleAccordion(openId: string | null, clicked: string): string | null {
  return openId === clicked ? null : clicked;
}

/** Recursively removes hidden pages and drops any group or sub-group left empty. */
export function shownEntries(
  hidden: readonly string[],
  entries: readonly NavEntry[] = ENTRIES,
): NavEntry[] {
  return entries.flatMap((e): NavEntry[] => {
    if (!isGroup(e)) return hidden.includes(e.href) ? [] : [e];
    const items = shownEntries(hidden, e.items);
    return items.length ? [{ ...e, items }] : [];
  });
}

/** The Minecraft packs the account shows, in the menu's order (5.17.1): the pack bar's packs. */
export const shownPacks = (hiddenGames: readonly string[]) =>
  MC_PACKS.filter((p) => !hiddenGames.includes(p.key));

/** Computes the page hrefs hidden from navigation for a set of hidden game keys. */
export function hiddenHrefsForGames(hiddenGames: readonly string[]): string[] {
  const hidden = new Set(hiddenGames);
  const mcSet = new Set<string>(MC_PACKS.map((p) => p.key));
  const out = GAMES.filter((g) => hidden.has(g.key)).flatMap((g) =>
    mcSet.has(g.key) ? [g.href, `${g.href}/walkthrough`, `${g.href}/builds`] : [g.href],
  );
  // Minecraft leaves the menu only when every pack is hidden.
  if (MC_PACKS.every((p) => hidden.has(p.key))) {
    out.push(MINECRAFT_HREF, "/minecraft/mod", "/atmons/download");
  }
  return out;
}
