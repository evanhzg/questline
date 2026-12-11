import { describe, expect, it } from "vitest";
import { MC_PACKS } from "@questline/minecraft";
import {
  activeSubGroup,
  allPages,
  ENTRIES,
  hiddenHrefsForGames,
  inGroup,
  isCurrentPage,
  isGroup,
  shownEntries,
  toggleAccordion,
  type NavGroup,
} from "./nav";

const minecraftGroup = () =>
  ENTRIES.find((e): e is NavGroup => isGroup(e) && e.group === "minecraft")!;

describe("nested navigation (5.17)", () => {
  it("gives every Minecraft pack a sub-group with icons on sub and sub-sub items", () => {
    const mc = minecraftGroup();
    expect(mc.icon).toBe("minecraft");
    const subGroups = mc.items.filter(isGroup);
    expect(subGroups.map((s) => s.group)).toEqual(MC_PACKS.map((p) => `mc-${p.key}`));
    for (const sub of subGroups) {
      expect(sub.icon).toBeTruthy();
      expect(sub.items).toHaveLength(3);
      for (const leaf of sub.items) {
        expect(isGroup(leaf)).toBe(false);
        expect(leaf.icon).toBeTruthy();
      }
    }
    const mod = mc.items.find((i) => !isGroup(i) && i.href === "/minecraft/mod");
    expect(mod).toBeTruthy();
    expect(mod?.icon).toBe("download");
  });

  it("enforces at most one open sub-group at a time", () => {
    let open: string | null = null;
    open = toggleAccordion(open, "mc-atmons");
    expect(open).toBe("mc-atmons");
    open = toggleAccordion(open, "mc-vanilla");
    expect(open).toBe("mc-vanilla");
    open = toggleAccordion(open, "mc-vanilla");
    expect(open).toBeNull();
  });

  it("detects active sub-groups and current pages across all pack routes", () => {
    const mc = minecraftGroup();
    expect(activeSubGroup(mc, "/atmons")).toBe("mc-atmons");
    expect(activeSubGroup(mc, "/atmons/builds/iron-farm")).toBe("mc-atmons");
    expect(activeSubGroup(mc, "/mc/vanilla/walkthrough")).toBe("mc-vanilla");
    expect(activeSubGroup(mc, "/mc/allofcreate/builds/iron-farm")).toBe("mc-allofcreate");
    expect(activeSubGroup(mc, "/minecraft/mod")).toBeNull();
    expect(inGroup(mc, "/minecraft/mod")).toBe(true);
    expect(inGroup(mc, "/atmons/download")).toBe(true);
    expect(inGroup(mc, "/planner")).toBe(false);

    const pages = allPages(mc);
    const mod = pages.find((p) => p.href === "/minecraft/mod")!;
    expect(isCurrentPage(mod, "/minecraft/mod")).toBe(true);
    expect(isCurrentPage(mod, "/atmons/download")).toBe(true);
    const vanillaBuilds = pages.find((p) => p.href === "/mc/vanilla/builds")!;
    expect(isCurrentPage(vanillaBuilds, "/mc/vanilla/builds")).toBe(true);
    expect(isCurrentPage(vanillaBuilds, "/mc/vanilla/builds/cobble-gen")).toBe(true);
    const vanillaBook = pages.find((p) => p.href === "/mc/vanilla")!;
    expect(isCurrentPage(vanillaBook, "/mc/vanilla")).toBe(true);
    expect(isCurrentPage(vanillaBook, "/mc/vanilla/walkthrough")).toBe(false);
  });

  it("hides individual packs while keeping the rest and the Mod page", () => {
    const hidden = hiddenHrefsForGames(["vanilla", "homestead"]);
    const shown = shownEntries(hidden);
    const mc = shown.find((e): e is NavGroup => isGroup(e) && e.group === "minecraft")!;
    expect(mc.items.filter(isGroup).map((g) => g.group)).toEqual([
      "mc-atmons",
      "mc-atm10tts",
      "mc-allofcreate",
    ]);
    expect(mc.items.some((i) => !isGroup(i) && i.href === "/minecraft/mod")).toBe(true);
  });

  it("drops the entire Minecraft group only when every pack is hidden", () => {
    const hidden = hiddenHrefsForGames(MC_PACKS.map((p) => p.key));
    const shown = shownEntries(hidden);
    expect(shown.some((e) => isGroup(e) && e.group === "minecraft")).toBe(false);
  });
});
