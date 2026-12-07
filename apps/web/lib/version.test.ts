import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = join(import.meta.dirname, "..", "..", "..");

describe("release version", () => {
  it("is the newest CHANGELOG entry, so the site shows what is deployed", () => {
    const release = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version;
    const newest = readFileSync(join(root, "CHANGELOG.md"), "utf8").match(
      /^## (\d+\.\d+\.\d+)$/m,
    )?.[1];
    expect(release).toBe(newest);
  });
});
