import { describe, expect, it } from "vitest";
import { CHAPTER_ENDS, CROSS_CHECKED_TROPHIES, GROUPS, LINES, TROPHIES, slug } from "./data";

describe("the 100% checklist", () => {
  it("has 35 lines: 12 Story and Tasks, 20 Exploration and Activities, 3 Discovery", () => {
    expect(LINES).toHaveLength(35);
    const count = (g: string) => LINES.filter((l) => l.group === g).length;
    expect(Object.fromEntries(Object.keys(GROUPS).map((g) => [g, count(g)]))).toEqual({
      "story-tasks": 12,
      exploration: 20,
      discovery: 3,
    });
    expect(new Set(LINES.map((l) => l.id)).size).toBe(35);
  });

  it("weighs 100 points: story 50, optional tasks 6, gang operations 3", () => {
    expect(LINES.reduce((s, l) => s + l.weight, 0)).toBe(100);
    const w = (id: string) => LINES.find((l) => l.id === id)!.weight;
    expect([w("story"), w("optional-tasks"), w("gang-operations")]).toEqual([50, 6, 3]);
    expect(LINES.filter((l) => l.weight === 2)).toHaveLength(9);
    expect(LINES.filter((l) => l.weight === 1)).toHaveLength(23);
  });

  it.each(LINES.map((l) => [l.name, l] as const))("%s has a sane target", (_, l) => {
    expect(l.target).toBeGreaterThan(0);
    if (l.total !== undefined) expect(l.total).toBeGreaterThanOrEqual(l.target);
    if (l.unit === "dollars") expect(l.target % 1000).toBe(0);
    expect(l.confidence).toBeGreaterThan(0);
    expect(l.confidence).toBeLessThanOrEqual(1);
  });

  it("keeps the guides' totals", () => {
    const of = (id: string) => {
      const l = LINES.find((x) => x.id === id)!;
      return `${l.target}/${l.total}`;
    };
    expect(of("cocaine-flamingos")).toBe("100/125");
    expect(of("animals-discovered")).toBe("100/255");
    expect(of("vehicles-discovered")).toBe("200/277");
    expect(of("stunts")).toBe("300/397");
    expect(of("waink-locations")).toBe("100/108");
  });
});

describe("the trophies", () => {
  it("has 55: 1 platinum, 2 gold, 6 silver, 46 bronze", () => {
    expect(TROPHIES).toHaveLength(55);
    const count = (g: string) => TROPHIES.filter((t) => t.grade === g).length;
    expect([count("platinum"), count("gold"), count("silver"), count("bronze")]).toEqual([
      1, 2, 6, 46,
    ]);
    expect(new Set(TROPHIES.map((t) => t.id)).size).toBe(55);
    expect(new Set(TROPHIES.map((t) => t.name)).size).toBe(55);
  });

  it("links shared counters to real lines, never past the line's total", () => {
    for (const t of TROPHIES.filter((x) => x.counts)) {
      const l = LINES.find((x) => x.id === t.counts!.line);
      expect(l, t.name).toBeDefined();
      expect(t.counts!.target).toBeLessThanOrEqual(l!.total ?? l!.target);
    }
  });

  it("names real trophies for the chapter ends and the cross-checks", () => {
    const ids = new Set(TROPHIES.map((t) => t.id));
    for (const id of Object.values(CHAPTER_ENDS)) expect(ids).toContain(id);
    for (const id of CROSS_CHECKED_TROPHIES) expect(ids).toContain(id);
    expect(TROPHIES.filter((t) => t.chapter).every((t) => t.chapter! >= 1 && t.chapter! <= 5)).toBe(
      true,
    );
  });

  it("makes ids from names", () => {
    expect(slug("Don't Touch My Deck")).toBe("dont-touch-my-deck");
    expect(slug("In The Beginning…")).toBe("in-the-beginning");
    expect(slug("Vice City, Baby!")).toBe("vice-city-baby");
  });
});
