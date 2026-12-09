import { describe, expect, it } from "vitest";
import { parseSnbt, parseSnbtCompound, SnbtError } from "./snbt";

describe("SNBT values", () => {
  it.each([
    ["1b", 1],
    ["0B", 0],
    ["-3s", -3],
    ["42", 42],
    ["5L", 5],
    ["7l", 7],
    ["1.5f", 1.5],
    ["2.0d", 2],
    ["-0.25D", -0.25],
    ["3.0", 3],
    [".5d", 0.5],
    ["1e3", 1000],
    ["1.0E-2d", 0.01],
    ["+4", 4],
  ])("reads the number %s", (text, value) => {
    expect(parseSnbt(text)).toBe(value);
  });

  it("keeps a long beyond 2^53 exact as a bigint", () => {
    expect(parseSnbt("8352280757313595670L")).toBe(8352280757313595670n);
    expect(parseSnbt("-6355363837720688303L")).toBe(-6355363837720688303n);
  });

  it("reads booleans, and bare words as strings", () => {
    expect(parseSnbt("true")).toBe(true);
    expect(parseSnbt("false")).toBe(false);
    expect(parseSnbt("minecraft.stone")).toBe("minecraft.stone");
    expect(parseSnbt("1.5b")).toBe("1.5b");
    expect(parseSnbt("12ab")).toBe("12ab");
  });

  it("reads double- and single-quoted strings with escapes", () => {
    expect(parseSnbt(`"a \\"b\\" c"`)).toBe('a "b" c');
    expect(parseSnbt(`'it\\'s "fine"'`)).toBe(`it's "fine"`);
    expect(parseSnbt(`"back\\\\slash"`)).toBe("back\\slash");
    expect(parseSnbt(`"line\\nbreak\\ttab"`)).toBe("line\nbreak\ttab");
    expect(parseSnbt(`"\\u00e9t\\u00E9"`)).toBe("été");
    expect(parseSnbt(`"Pokémon ★"`)).toBe("Pokémon ★");
    expect(parseSnbt(`""`)).toBe("");
  });

  it("reads lists with commas, without them, and spread over lines", () => {
    expect(parseSnbt("[1, 2, 3]")).toEqual([1, 2, 3]);
    expect(parseSnbt("[1 2 3]")).toEqual([1, 2, 3]);
    expect(parseSnbt('[\n\t"a"\n\t"b"\n]')).toEqual(["a", "b"]);
    expect(parseSnbt("[1, 2,]")).toEqual([1, 2]);
    expect(parseSnbt("[ ]")).toEqual([]);
    expect(parseSnbt("[]")).toEqual([]);
    expect(parseSnbt("[[1b], [2b, 3b]]")).toEqual([[1], [2, 3]]);
  });

  it("reads typed arrays", () => {
    expect(parseSnbt("[I; 1, 2, -3]")).toEqual([1, 2, -3]);
    expect(parseSnbt("[I;-1000000000,1,-1000000000]")).toEqual([-1000000000, 1, -1000000000]);
    expect(parseSnbt("[B; 1b, 0b]")).toEqual([1, 0]);
    expect(parseSnbt("[L; 1L, 9007199254740993L]")).toEqual([1, 9007199254740993n]);
    expect(parseSnbt("[I;]")).toEqual([]);
    expect(parseSnbt("[I ; 4 5]")).toEqual([4, 5]);
  });

  it("refuses a typed array holding anything but whole numbers", () => {
    expect(() => parseSnbt('[I; "a"]')).toThrow(SnbtError);
    expect(() => parseSnbt("[I; 1.5d]")).toThrow(/whole number/);
  });

  it("reads compounds with unquoted, dotted and quoted keys, with or without commas", () => {
    expect(parseSnbt("{a: 1, b: 2}")).toEqual({ a: 1, b: 2 });
    expect(parseSnbt("{\n\ta: 1\n\tb: 2\n}")).toEqual({ a: 1, b: 2 });
    expect(parseSnbt(`{ "patchouli:book": "x", 'it\\'s': 1 }`)).toEqual({
      "patchouli:book": "x",
      "it's": 1,
    });
    expect(parseSnbt('{quest.0A1B.title: "Hi"}')).toEqual({ "quest.0A1B.title": "Hi" });
    expect(parseSnbt("{ }")).toEqual({});
    expect(parseSnbt("{a:{b:{c:[I;1]}}}")).toEqual({ a: { b: { c: [1] } } });
  });

  it("keeps a key such as __proto__ as data", () => {
    const v = parseSnbtCompound('{__proto__: "x", a: 1}');
    expect(Object.keys(v)).toEqual(["__proto__", "a"]);
    expect(({} as Record<string, unknown>).x).toBeUndefined();
  });

  it("lets a later duplicate key win", () => {
    expect(parseSnbt("{a: 1, a: 2}")).toEqual({ a: 2 });
  });

  it("reads a chapter as FTB Quests writes it", () => {
    const text = `{
\tfilename: "getting_started"
\tid: "31418B71DABE377A"
\torder_index: 0
\tquest_links: [ ]
\tquests: [
\t\t{
\t\t\tdependencies: ["270BEFADE842144B"]
\t\t\tid: "4E943465A0F727A9"
\t\t\toptional: true
\t\t\ttasks: [{
\t\t\t\tcount: 16L
\t\t\t\tid: "627ADA33FEF51C73"
\t\t\t\titem: { components: { "patchouli:book": "cobblepedia:cobblepedia" }, count: 1, id: "patchouli:guide_book" }
\t\t\t\ttype: "item"
\t\t\t}]
\t\t\tx: 1.5d
\t\t\ty: -1.0d
\t\t}
\t]
}`;
    expect(parseSnbtCompound(text)).toEqual({
      filename: "getting_started",
      id: "31418B71DABE377A",
      order_index: 0,
      quest_links: [],
      quests: [
        {
          dependencies: ["270BEFADE842144B"],
          id: "4E943465A0F727A9",
          optional: true,
          tasks: [
            {
              count: 16,
              id: "627ADA33FEF51C73",
              item: {
                components: { "patchouli:book": "cobblepedia:cobblepedia" },
                count: 1,
                id: "patchouli:guide_book",
              },
              type: "item",
            },
          ],
          x: 1.5,
          y: -1,
        },
      ],
    });
  });

  it("skips a byte-order mark and Windows line ends", () => {
    expect(parseSnbt("﻿{\r\n\ta: 1\r\n}\r\n")).toEqual({ a: 1 });
  });

  it.each([
    ["{a: 1", "Unclosed compound"],
    ["[1, 2", "Unclosed list"],
    ['"open', "Unclosed string"],
    ["{a 1}", 'Expected ":"'],
    ["{: 1}", "Expected a key"],
    ["{a: }", 'Unexpected "}"'],
    ["{a: 1} x", "Unexpected text after the value"],
    ["", "Expected a value"],
    ['"\\uZZZZ"', "Bad \\u escape"],
  ])("refuses %j: %s", (text, message) => {
    expect(() => parseSnbt(text)).toThrow(message);
  });

  it("says where the error is", () => {
    try {
      parseSnbt("{\n\ta: 1\n\tb 2\n}");
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(SnbtError);
      expect((e as SnbtError).line).toBe(3);
      expect((e as SnbtError).column).toBe(4);
    }
  });

  it("refuses a root that is not a compound where one is needed", () => {
    expect(() => parseSnbtCompound("[1]")).toThrow("not a compound");
  });
});
