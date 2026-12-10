import { describe, expect, it } from "vitest";
import { batchEntries, checkTranslation, readTexts } from "./texts";

const ID = "0000A88BB40B2149";

describe("reading the pack's texts", () => {
  it("keeps player text, joins description lines, skips the rest", () => {
    const t = readTexts([
      `{\n\tquest.${ID}.title: "Hello"\n\tquest.${ID}.quest_desc: ["a", "b"]\n\timage.${ID}.title: "x"\n}`,
    ]);
    expect([...t]).toEqual([
      [`quest.${ID}.title`, "Hello"],
      [`quest.${ID}.quest_desc`, "a\nb"],
    ]);
  });
});

describe("checking a translation", () => {
  it("accepts the same formatting and lines", () => {
    expect(checkTranslation("&6Gold&r ingot\\n{x:1}", "&6Or&r lingot\\n{x:1}")).toBe(true);
  });
  it("turns down lost codes, other line counts, empties and runaway length", () => {
    expect(checkTranslation("&6Gold&r", "Or")).toBe(false);
    expect(checkTranslation("&6Gold&r", "&6Or")).toBe(false);
    expect(checkTranslation("a\nb", "a b")).toBe(false);
    expect(checkTranslation("a", "  ")).toBe(false);
    expect(checkTranslation("a", "x".repeat(500))).toBe(false);
  });
});

describe("batches", () => {
  it("caps items and size", () => {
    const e = Array.from({ length: 7 }, (_, i) => ({ key: `k${i}`, text: "x".repeat(100) }));
    expect(batchEntries(e, 10_000, 3).map((b) => b.length)).toEqual([3, 3, 1]);
    expect(batchEntries(e, 250, 30).map((b) => b.length)).toEqual([2, 2, 2, 1]);
  });
});
