// The files the browser needs to read a screenshot with Tesseract: its worker, the WebAssembly core
// (one of three builds, picked by what the device supports) and the English model. Questline serves
// them itself, from the installed packages, so nothing loads from a CDN and no image leaves the device.
import path from "node:path";
import { OCR_VERSION } from "./ocr-version";

const FILES: Record<string, { from: string[]; type: string }> = {
  "worker.min.js": { from: ["tesseract.js", "dist"], type: "text/javascript" },
  "tesseract-core-relaxedsimd-lstm.wasm.js": {
    from: ["tesseract.js-core"],
    type: "text/javascript",
  },
  "tesseract-core-simd-lstm.wasm.js": { from: ["tesseract.js-core"], type: "text/javascript" },
  "tesseract-core-lstm.wasm.js": { from: ["tesseract.js-core"], type: "text/javascript" },
  // Fetched and unzipped by the worker itself, so it is sent as is, not as a compressed response.
  "eng.traineddata.gz": {
    from: ["@tesseract.js-data", "eng", "4.0.0_best_int"],
    type: "application/octet-stream",
  },
};

/** The file on disk and its type, or null for anything else. */
export function ocrFile(version: string, name: string): { file: string; type: string } | null {
  const f = version === OCR_VERSION ? FILES[name] : undefined;
  if (!f || !Object.hasOwn(FILES, name)) return null;
  return { file: path.join(process.cwd(), "node_modules", ...f.from, name), type: f.type };
}
