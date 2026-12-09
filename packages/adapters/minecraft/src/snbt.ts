// A reader for SNBT, the text form of Minecraft's NBT, as FTB Quests writes it: compounds with quoted or
// unquoted keys, lists with or without commas (FTB puts one value per line), typed arrays such as
// [I; 1, 2], numbers with a type suffix (1b, 3s, 5L, 1.5f, 2.0d), quoted strings and booleans.
// Every number comes out as a JS number, except a whole number too big for one, which comes out as a
// bigint so nothing is rounded (FTB Quests wrote its IDs as such longs before it moved to hex strings).

export type Snbt = string | number | bigint | boolean | Snbt[] | { [key: string]: Snbt };
export type SnbtCompound = { [key: string]: Snbt };

export class SnbtError extends Error {
  constructor(
    message: string,
    readonly line: number,
    readonly column: number,
  ) {
    super(`${message} at line ${line}, column ${column}`);
  }
}

/** Characters SNBT allows in an unquoted key or value. */
const BARE = /[0-9A-Za-z_\-.+]/;
const INTEGER = /^[-+]?(?:0|[1-9][0-9]*)$/;
const INTEGER_SUFFIXED = /^([-+]?(?:0|[1-9][0-9]*))([bBsSlLiI])$/;
const DECIMAL = /^[-+]?(?:[0-9]+\.?[0-9]*|\.[0-9]+)(?:[eE][-+]?[0-9]+)?([fFdD])?$/;

/** Parses one SNBT value; the whole text must be that value, with only whitespace around it. */
export function parseSnbt(text: string): Snbt {
  const r = new Reader(text);
  r.skip();
  const v = r.value();
  r.skip();
  if (!r.done()) r.fail("Unexpected text after the value");
  return v;
}

/** Parses a file whose root is a compound, as every FTB Quests file is. */
export function parseSnbtCompound(text: string): SnbtCompound {
  const v = parseSnbt(text);
  if (!isCompound(v)) throw new SnbtError("The root is not a compound", 1, 1);
  return v;
}

export const isCompound = (v: unknown): v is SnbtCompound =>
  typeof v === "object" && v !== null && !Array.isArray(v);

class Reader {
  private i = 0;
  constructor(private readonly s: string) {}

  done() {
    return this.i >= this.s.length;
  }

  fail(message: string, at = this.i): never {
    const before = this.s.slice(0, at);
    const line = before.split("\n").length;
    const column = at - before.lastIndexOf("\n");
    throw new SnbtError(message, line, column);
  }

  /** Skips whitespace, including a byte-order mark at the start. */
  skip() {
    while (this.i < this.s.length && /[\s﻿]/.test(this.s[this.i]!)) this.i++;
  }

  private peek() {
    return this.s[this.i];
  }

  private expect(c: string) {
    if (this.s[this.i] !== c) this.fail(`Expected "${c}"`);
    this.i++;
  }

  value(): Snbt {
    const c = this.peek();
    if (c === undefined) this.fail("Expected a value, found the end");
    if (c === "{") return this.compound();
    if (c === "[") return this.list();
    if (c === '"' || c === "'") return this.quoted();
    return this.literal();
  }

  /** After a value inside a compound or list: an optional comma, then whitespace. */
  private separator() {
    this.skip();
    if (this.peek() === ",") {
      this.i++;
      this.skip();
    }
  }

  private compound(): SnbtCompound {
    this.expect("{");
    // Keys such as "__proto__" stay plain data.
    const out: SnbtCompound = Object.create(null);
    this.skip();
    while (this.peek() !== "}") {
      if (this.done()) this.fail("Unclosed compound");
      const key = this.key();
      this.skip();
      this.expect(":");
      this.skip();
      out[key] = this.value();
      this.separator();
    }
    this.i++;
    return { ...out };
  }

  private key(): string {
    const c = this.peek();
    if (c === '"' || c === "'") return this.quoted();
    const start = this.i;
    while (this.i < this.s.length && BARE.test(this.s[this.i]!)) this.i++;
    if (this.i === start) this.fail("Expected a key");
    return this.s.slice(start, this.i);
  }

  private list(): Snbt[] {
    this.expect("[");
    // A typed array: [B; ...], [I; ...] or [L; ...].
    const typed = /^([BIL])\s*;/.exec(this.s.slice(this.i, this.i + 8));
    if (typed) {
      this.i += typed[0].length;
      return this.array(typed[1] as "B" | "I" | "L");
    }
    const out: Snbt[] = [];
    this.skip();
    while (this.peek() !== "]") {
      if (this.done()) this.fail("Unclosed list");
      out.push(this.value());
      this.separator();
    }
    this.i++;
    return out;
  }

  private array(kind: "B" | "I" | "L"): Snbt[] {
    const out: Snbt[] = [];
    this.skip();
    while (this.peek() !== "]") {
      if (this.done()) this.fail("Unclosed array");
      const at = this.i;
      const v = this.literal();
      if (typeof v !== "number" && typeof v !== "bigint")
        this.fail(`Expected a number in a [${kind};] array`, at);
      if (typeof v === "number" && !Number.isInteger(v))
        this.fail(`Expected a whole number in a [${kind};] array`, at);
      out.push(v);
      this.separator();
    }
    this.i++;
    return out;
  }

  private quoted(): string {
    const q = this.s[this.i]!;
    const start = this.i;
    this.i++;
    let out = "";
    for (;;) {
      if (this.done()) this.fail("Unclosed string", start);
      const c = this.s[this.i++]!;
      if (c === q) return out;
      if (c !== "\\") {
        out += c;
        continue;
      }
      const e = this.s[this.i++];
      if (e === undefined) this.fail("Unclosed string", start);
      if (e === "n") out += "\n";
      else if (e === "t") out += "\t";
      else if (e === "r") out += "\r";
      else if (e === "b") out += "\b";
      else if (e === "f") out += "\f";
      else if (e === "u") {
        const hex = this.s.slice(this.i, this.i + 4);
        if (!/^[0-9a-fA-F]{4}$/.test(hex)) this.fail("Bad \\u escape");
        out += String.fromCharCode(parseInt(hex, 16));
        this.i += 4;
      } else out += e; // \\, \", \' and anything else stand for themselves.
    }
  }

  /** An unquoted token: a number with an optional type suffix, true or false, or a bare string. */
  private literal(): Snbt {
    const start = this.i;
    while (this.i < this.s.length && BARE.test(this.s[this.i]!)) this.i++;
    if (this.i === start) this.fail(`Unexpected "${this.s[this.i]}"`);
    return readLiteral(this.s.slice(start, this.i));
  }
}

function readLiteral(t: string): Snbt {
  if (t === "true") return true;
  if (t === "false") return false;
  const suffixed = INTEGER_SUFFIXED.exec(t);
  if (suffixed || INTEGER.test(t)) {
    const digits = suffixed ? suffixed[1]! : t;
    const n = Number(digits);
    // A long beyond 2^53 stays exact.
    return Number.isSafeInteger(n) ? n : BigInt(digits);
  }
  if (DECIMAL.test(t) && /[0-9]/.test(t)) return Number(t.replace(/[fFdD]$/, ""));
  return t;
}
