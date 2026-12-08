import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ocrFile } from "./ocr";
import { OCR_VERSION } from "./ocr-version";

describe("Tesseract's files, served by the site", () => {
  const names = [
    "worker.min.js",
    "tesseract-core-relaxedsimd-lstm.wasm.js",
    "tesseract-core-simd-lstm.wasm.js",
    "tesseract-core-lstm.wasm.js",
    "eng.traineddata.gz",
  ];

  it("are all installed where the route looks for them", () => {
    for (const name of names) {
      const found = ocrFile(OCR_VERSION, name);
      expect(found, name).not.toBeNull();
      expect(existsSync(found!.file), found!.file).toBe(true);
    }
  });

  it("serves nothing else, and nothing under another version", () => {
    expect(ocrFile(OCR_VERSION, "package.json")).toBeNull();
    expect(ocrFile(OCR_VERSION, "../../package.json")).toBeNull();
    expect(ocrFile(OCR_VERSION, "toString")).toBeNull();
    expect(ocrFile("6.0.0", "worker.min.js")).toBeNull();
  });
});
