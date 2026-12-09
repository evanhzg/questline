import { readFile } from "node:fs/promises";
import { notFound } from "@/lib/api";
import { ocrFile } from "@/lib/ocr";

/** Tesseract's worker, core and English model, for reading screenshots in the browser. */
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ version: string; file: string }> },
) {
  const { version, file } = await params;
  const found = ocrFile(version, file);
  if (!found) return notFound();
  const body = await readFile(found.file);
  return new Response(new Uint8Array(body), {
    headers: {
      "content-type": found.type,
      "content-length": String(body.length),
      // The version is in the path, so a file never changes under its address.
      "cache-control": "public, max-age=31536000, immutable",
    },
  });
}
