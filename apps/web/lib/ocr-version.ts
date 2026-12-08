// Shared by the page that reads screenshots and the route that serves Tesseract's files (lib/ocr.ts).

/** Bumped with tesseract.js, its core or the English model, so the long cache never serves an old file. */
export const OCR_VERSION = "7.0.0-eng1";
/** Where the browser finds them: worker, core and model all sit in this one folder. */
export const OCR_BASE = `/ocr/${OCR_VERSION}`;
