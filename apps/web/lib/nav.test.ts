import { describe, expect, it } from "vitest";
import { MC_PACKS } from "@questline/minecraft";
import {
  ENTRIES,
  hiddenHrefsForGames,
  isCurrentPage,
  isGroup,
  MINECRAFT_HREF,
  shownEntries,
  shownPacks,
  toggleAccordion,
  type NavPage,
} from "./nav";

const minecraft = (entries = ENTRIES) =>
  entries.find((e): e is NavPage => !isGroup(e) && e.href === MINECRAFT_HREF);

describe("Minecraft in the menu (5.17.1)", () => {
  it("is one entry, with its icon, standing for every pack's pages", () => {
    const mc = minecraft()!;
    expect(mc.icon).toBe("minecraft");
    expect(ENTRIES.some((e) => isGroup(e) && e.group === "minecraft")).toBe(false);
    for (const path of [
      "/minecraft",
      "/minecraft/mod",
      "/atmons",
      "/atmons/walkthrough",
      "/atmons/builds/iron-farm",
      "/atmons/download",
      "/mc/vanilla/walkthrough",
      "/mc/allofcreate/builds/iron-farm",
    ])
      expect(isCurrentPage(mc, path), path).toBe(true);
    expect(isCurrentPage(mc, "/planner")).toBe(false);
    // A prefix is a whole area, not the start of another word.
    expect(isCurrentPage(mc, "/atmonsx")).toBe(false);
  });

  it("stays while one pack is shown, and goes when every pack is hidden", () => {
    expect(minecraft(shownEntries(hiddenHrefsForGames(["vanilla", "homestead"])))).toBeTruthy();
    const all = hiddenHrefsForGames(MC_PACKS.map((p) => p.key));
    expect(minecraft(shownEntries(all))).toBeUndefined();
  });

  it("lists the packs shown, in order, for the pack bar", () => {
    expect(shownPacks(["vanilla", "homestead"]).map((p) => p.key)).toEqual([
      "atmons",
      "atm10tts",
      "allofcreate",
    ]);
    expect(shownPacks([])).toHaveLength(MC_PACKS.length);
  });

  it("keeps the accordion rule for groups: one open at a time", () => {
    let open: string | null = null;
    open = toggleAccordion(open, "a");
    expect(open).toBe("a");
    open = toggleAccordion(open, "b");
    expect(open).toBe("b");
    expect(toggleAccordion(open, "b")).toBeNull();
  });
});
