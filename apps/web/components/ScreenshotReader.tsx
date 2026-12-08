"use client";

// Reads GTA 6 screenshots on this device. The game runs on a PS5, so a screenshot comes from the
// PlayStation App (saved to Photos) or a USB drive. Tesseract reads it here, in the browser; only the
// text and where it sits go to Questline, which works out what it says. The image never leaves the
// device. What was read waits under "From your screen" until you tick and apply it.
import { useRef, useState } from "react";
import type { Worker } from "tesseract.js";
import { OCR_BASE } from "@/lib/ocr-version";

type Box = { text: string; x: number; y: number; w: number; h: number };
type Screen = { width: number; height: number; lines: Box[] };
type Outcome = "reading" | "sent" | "known" | "nothing" | "failed";
type FileState = { key: string; name: string; outcome: Outcome; screen?: Screen; why?: string };

const SAID: Record<Outcome, string> = {
  reading: "Reading…",
  sent: "Read. Check it under From your screen.",
  known: "Already read.",
  nothing: "Nothing about GTA 6 progress found.",
  failed: "Could not read it.",
};

async function sha256(buf: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", buf);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** The width to read at: 4K comes down to 2560, and small images go up so their text is tall enough. */
const readWidth = (w: number) => (w > 2560 || w < 1000 ? 2560 : w < 1600 ? 1920 : w);

/**
 * The screenshot made easier to read: at readWidth, in grey, and turned to dark text on light when the
 * screen is mostly dark. The grey is each pixel's lowest channel, not its brightness: the game writes
 * white or pale grey on pink and purple, which brightness alone barely tells apart, but white is high
 * in every channel and the background is not. Checked on real screenshots (task 2.4).
 */
async function prepare(file: File): Promise<HTMLCanvasElement> {
  const bitmap = await createImageBitmap(file);
  const scale = readWidth(bitmap.width) / bitmap.width;
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const px = img.data;
  let sum = 0;
  for (let i = 0; i < px.length; i += 4) {
    const grey = Math.min(px[i]!, px[i + 1]!, px[i + 2]!);
    px[i] = px[i + 1] = px[i + 2] = grey;
    sum += grey;
  }
  if (sum / (px.length / 4) < 128) {
    for (let i = 0; i < px.length; i += 4) px[i] = px[i + 1] = px[i + 2] = 255 - px[i]!;
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

async function startWorker(): Promise<Worker> {
  const { createWorker, PSM } = await import("tesseract.js");
  // Absolute addresses on this site: the worker, its core and the model load from here, not a CDN.
  const base = new URL(OCR_BASE, window.location.origin).href;
  const worker = await createWorker("eng", 1, {
    workerPath: `${base}/worker.min.js`,
    corePath: base,
    langPath: base,
    gzip: true,
    workerBlobURL: false,
  });
  // Sparse text: menus are scattered labels and values. The default (one block of text) joins the
  // two columns of a Progress page and drops whole rows.
  await worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT });
  return worker;
}

type Bbox = { x0: number; y0: number; x1: number; y1: number };
type Word = { text: string; bbox: Bbox };

/** A line cut where the gap between two words is wide: a name and its value, or two columns. */
function pieces(line: { words: Word[]; bbox: Bbox }): Box[] {
  const gap = Math.max(line.bbox.y1 - line.bbox.y0, 12) * 1.5;
  const groups: Word[][] = [];
  for (const w of line.words) {
    const group = groups.at(-1);
    const last = group?.at(-1);
    if (group && last && w.bbox.x0 - last.bbox.x1 <= gap) group.push(w);
    else groups.push([w]);
  }
  return groups.map((ws) => {
    const x0 = Math.min(...ws.map((w) => w.bbox.x0));
    const y0 = Math.min(...ws.map((w) => w.bbox.y0));
    return {
      text: ws
        .map((w) => w.text)
        .join(" ")
        .trim()
        .slice(0, 300),
      x: Math.max(0, Math.round(x0)),
      y: Math.max(0, Math.round(y0)),
      w: Math.max(0, Math.round(Math.max(...ws.map((w) => w.bbox.x1)) - x0)),
      h: Math.max(0, Math.round(Math.max(...ws.map((w) => w.bbox.y1)) - y0)),
    };
  });
}

async function read(worker: Worker, canvas: HTMLCanvasElement): Promise<Screen> {
  const { data } = await worker.recognize(canvas, {}, { blocks: true });
  const lines = (data.blocks ?? []).flatMap((b) => b.paragraphs.flatMap((p) => p.lines));
  return {
    width: canvas.width,
    height: canvas.height,
    lines: lines
      .flatMap(pieces)
      .filter((l) => l.text)
      .slice(0, 500),
  };
}

export function ScreenshotReader() {
  const input = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<FileState[]>([]);
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);

  const update = (key: string, change: Partial<FileState>) =>
    setFiles((all) => all.map((f) => (f.key === key ? { ...f, ...change } : f)));

  const readAll = async (list: File[]) => {
    const images = list.filter((f) => f.type.startsWith("image/"));
    if (!images.length || busy) return;
    setBusy(true);
    const batch = images.map((f, i) => ({
      file: f,
      state: { key: `${Date.now()}-${i}`, name: f.name, outcome: "reading" as Outcome },
    }));
    setFiles((all) => [...batch.map((b) => b.state), ...all].slice(0, 20));
    let worker: Worker | null = null;
    try {
      for (const { file, state } of batch) {
        try {
          const imageHash = await sha256(await file.arrayBuffer());
          worker ??= await startWorker();
          const screen = await read(worker, await prepare(file));
          const res = await fetch("/api/readings", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              game: "gta6",
              source: "upload",
              imageHash,
              capturedAt: new Date(file.lastModified || Date.now()).toISOString(),
              screen,
            }),
          });
          if (!res.ok) throw new Error(`Questline answered ${res.status}.`);
          const body = (await res.json()) as { created?: boolean; skipped?: string };
          const outcome: Outcome = body.skipped ? "nothing" : body.created ? "sent" : "known";
          update(state.key, { outcome, screen });
        } catch (e) {
          update(state.key, {
            outcome: "failed",
            why: e instanceof Error ? e.message : "Unknown error.",
          });
        }
      }
    } finally {
      await worker?.terminate();
      setBusy(false);
    }
  };

  const copy = async (f: FileState) => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(f.screen));
      setCopied(f.key);
    } catch {
      setCopied(null);
    }
  };

  return (
    <section
      className={`reader${over ? " over" : ""}`}
      aria-label="Read screenshots"
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        void readAll([...e.dataTransfer.files]);
      }}
    >
      <div className="reader-bar">
        <button
          type="button"
          className="btn"
          disabled={busy}
          onClick={() => input.current?.click()}
        >
          {busy ? "Reading screenshots…" : "Read screenshots"}
        </button>
        <p className="help">
          PS5 screenshots of Progress, Stats, 100% Completion or the trophy list: pick them from
          Photos or a USB drive, or drop them here. They are read on this device and only the text
          is sent. The first time, the reader downloads about 7 MB.
        </p>
        <input
          ref={input}
          type="file"
          accept="image/*"
          multiple
          hidden
          onChange={(e) => {
            void readAll([...(e.target.files ?? [])]);
            e.target.value = "";
          }}
        />
      </div>
      {files.length > 0 && (
        <ul className="reader-files" aria-live="polite">
          {files.map((f) => (
            <li key={f.key} className={f.outcome}>
              <span className="mono">{f.name}</span>
              <span>
                {SAID[f.outcome]}
                {f.why ? ` ${f.why}` : ""}
              </span>
              {f.screen && f.outcome !== "reading" && (
                <button type="button" className="link" onClick={() => void copy(f)}>
                  {copied === f.key ? "Copied" : "Copy what was read"}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
