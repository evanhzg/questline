import { describe, expect, it } from "vitest";
import { buildGraph } from "./graph";
import { isMcPackKey, mcPack, MC_PACKS, mcPaths } from "./packs";
import { buildWalkthrough, overlayBookTexts } from "./walkthrough";
import { VANILLA_VERSION, vanillaBook, vanillaTexts } from "./vanilla";

describe("Minecraft pack registry (5.17)", () => {
  it("lists All the Mons, Vanilla, ATM10 TTS, Homestead and All of Create", () => {
    expect(MC_PACKS.map((p) => p.key)).toEqual([
      "atmons",
      "vanilla",
      "atm10tts",
      "homestead",
      "allofcreate",
    ]);
    expect(isMcPackKey("vanilla")).toBe(true);
    expect(isMcPackKey("unknown")).toBe(false);
    expect(mcPaths(mcPack("atmons")!)).toEqual({
      book: "/atmons",
      walkthrough: "/atmons/walkthrough",
      builds: "/atmons/builds",
      build: expect.any(Function),
    });
    expect(mcPaths(mcPack("atm10tts")!).build("cobble-gen")).toBe("/mc/atm10tts/builds/cobble-gen");
  });
});

describe("built-in Vanilla 1.21.1 advancement book (5.17)", () => {
  const book = vanillaBook();
  const { en, fr } = vanillaTexts();

  it("has all five vanilla tabs with valid 16-hex ids and clean dependencies", () => {
    expect(book.chapters.map((c) => c.title)).toEqual([
      "Minecraft",
      "Nether",
      "The End",
      "Adventure",
      "Husbandry",
    ]);
    expect(book.quests.length).toBeGreaterThanOrEqual(80);
    const ids = new Set(book.quests.map((q) => q.id));
    expect(ids.size).toBe(book.quests.length);
    for (const q of book.quests) {
      expect(q.id).toMatch(/^[0-9A-F]{16}$/);
      for (const dep of q.dependencies) expect(ids.has(dep)).toBe(true);
    }
    const g = buildGraph(book, "vanilla");
    expect(g.nodes).toHaveLength(book.quests.length);
    expect(g.nodes[0]!.ref).toMatch(/^vanilla:quest:[0-9A-F]{16}$/);
  });

  it("builds a complete walkthrough in both English and French", () => {
    expect(en.size).toBe(fr.size);
    const wtEn = buildWalkthrough(book, VANILLA_VERSION, "en");
    const wtFr = buildWalkthrough(overlayBookTexts(book, fr), VANILLA_VERSION, "fr");
    expect(wtEn.counts.chapters).toBe(5);
    expect(wtEn.counts.quests).toBe(book.quests.length);
    expect(wtFr.chapters.map((c) => c.title)).toContain("L'End");
    expect(wtFr.chapters.map((c) => c.title)).toContain("Agriculture");
    const end = wtFr.chapters.find((c) => c.title === "L'End")!;
    expect(end.steps.some((s) => s.title === "Libérer l'End")).toBe(true);
  });
});
