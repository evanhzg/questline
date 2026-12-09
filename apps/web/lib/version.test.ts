import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { releaseOf, roadmap, steps } from "./roadmap";

const root = join(import.meta.dirname, "..", "..", "..");
const changelog = readFileSync(join(root, "CHANGELOG.md"), "utf8");
const entries = [...changelog.matchAll(/^## (\d+)\.(\d+)\.(\d+)$/gm)].map((m) => ({
  text: `${m[1]}.${m[2]}.${m[3]}`,
  n: [Number(m[1]), Number(m[2]), Number(m[3])] as const,
}));
const cmp = (a: readonly number[], b: readonly number[]) =>
  a[0]! - b[0]! || a[1]! - b[1]! || a[2]! - b[2]!;

describe("release version", () => {
  it("is the newest CHANGELOG entry, so the site shows what is deployed", () => {
    const release = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version;
    expect(release).toBe(entries[0]!.text);
  });

  it("only goes up: the newest entry is the highest, whatever phase the task is in", () => {
    const highest = entries.reduce((a, b) => (cmp(a.n, b.n) >= 0 ? a : b));
    expect(entries[0]!.text).toBe(highest.text);
  });

  it("has a CHANGELOG entry for the release of every done step", () => {
    const known = new Set(entries.map((e) => e.text));
    const missing = roadmap.phases
      .flatMap(steps)
      .filter((s) => s.status === "done" && !known.has(releaseOf(s)!))
      .map((s) => `${s.id} -> ${releaseOf(s)}`);
    expect(missing).toEqual([]);
  });
});
