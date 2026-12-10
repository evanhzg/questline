import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { modJar, modJarUrl, modReleaseUrl, modTag } from "./mod-download";

const root = path.join(import.meta.dirname, "../../..");

describe("the mod download (5.16.1)", () => {
  it("links to the release the workflow publishes", () => {
    expect(modTag("5.16.0")).toBe("mod-v5.16.0");
    expect(modJar("5.16.0")).toBe("questline_link-5.16.0.jar");
    expect(modJarUrl("5.16.0")).toBe(
      "https://github.com/evanhzg/questline/releases/download/mod-v5.16.0/questline_link-5.16.0.jar",
    );
    expect(modReleaseUrl("5.16.0")).toMatch(/\/releases\/tag\/mod-v5\.16\.0$/);
  });

  it("names the tag and the jar as the workflow and Gradle do", () => {
    const workflow = readFileSync(path.join(root, ".github/workflows/mod-release.yml"), "utf8");
    expect(workflow).toContain('tag="mod-v${version}"');
    expect(workflow).toContain('jar="build/libs/questline_link-${version}.jar"');
    const props = readFileSync(path.join(root, "mods/questline-link/gradle.properties"), "utf8");
    expect(props).toMatch(/^mod_id=questline_link$/m);
    expect(props).toMatch(/^mod_version=\d+\.\d+\.\d+$/m);
  });
});
