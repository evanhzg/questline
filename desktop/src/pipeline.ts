// One screenshot, start to end: read its text, keep it only if it is an MW4 camo screen, send the text
// to Questline, and say so in a notification. The image never leaves the PC; only the text does.
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { readScreen, type OcrScreen, type ScreenReading } from "@questline/mw4";

export type Source = "hotkey" | "steam";

/** What read.ps1 prints. */
export type ReadOutput = OcrScreen & { language?: string; tesseract?: boolean };

/** The body of POST /api/readings. */
export type ReadingBody = {
  game: "mw4";
  source: Source;
  imageHash: string;
  capturedAt: string;
  screen: OcrScreen;
};

export type SendResult =
  { ok: true; created: boolean } | { ok: true; skipped: string } | { ok: false; error: string };

export type Deps = {
  read: (file: string) => Promise<ReadOutput>;
  /** Undefined when no Questline address or token is set: readings then stay in the local log. */
  send?: (body: ReadingBody) => Promise<SendResult>;
  notify: (title: string, body: string) => Promise<void>;
  log: (entry: object) => Promise<void>;
};

export type Outcome =
  | { kind: "seen" }
  | { kind: "other" }
  | { kind: "local"; reading: ScreenReading }
  | { kind: "sent"; reading: ScreenReading; created: boolean }
  | { kind: "failed"; reading?: ScreenReading; error: string };

const int = (n: number) => Math.max(0, Math.round(Number.isFinite(n) ? n : 0));
const box = <T extends { text: string; x: number; y: number; w: number; h: number }>(b: T) => ({
  text: String(b.text).slice(0, 300),
  x: int(b.x),
  y: int(b.y),
  w: int(b.w),
  h: int(b.h),
});

/** Only the fields the server takes, in range, so a stray value never gets the reading refused. */
export function screenBody(out: ReadOutput): OcrScreen {
  return {
    width: Math.max(1, int(out.width)),
    height: Math.max(1, int(out.height)),
    lines: (out.lines ?? []).slice(0, 500).map(box),
    counters: (out.counters ?? []).slice(0, 200).map((c) => ({
      ...box(c),
      ...(c.conf !== undefined ? { conf: Math.min(100, Math.max(-1, c.conf)) } : {}),
      sure: Boolean(c.sure),
    })),
  };
}

const fieldsText = (r: ScreenReading) => {
  const n = r.fields.length;
  const unsure = r.fields.filter((f) => !f.sure).length;
  const what = n === 1 ? "1 field" : `${n} fields`;
  return unsure ? `${what}, ${unsure} to check` : what;
};

export class Pipeline {
  private hashes = new Set<string>();
  private queue = Promise.resolve();

  constructor(private deps: Deps) {}

  /** Screens are read one at a time, in the order they came. */
  add(file: string, source: Source): Promise<Outcome> {
    const run = this.queue.then(() => this.handle(file, source));
    this.queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  async handle(file: string, source: Source, now = new Date()): Promise<Outcome> {
    const imageHash = createHash("sha256")
      .update(await readFile(file))
      .digest("hex");
    if (this.hashes.has(imageHash)) return { kind: "seen" };
    this.hashes.add(imageHash);

    let out: ReadOutput;
    try {
      out = await this.deps.read(file);
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e);
      await this.deps.log({ at: now.toISOString(), file, source, error });
      return { kind: "failed", error };
    }
    const screen = screenBody(out);
    const reading = readScreen(screen);
    await this.deps.log({ at: now.toISOString(), file, source, imageHash, screen, reading });
    if (!reading) return { kind: "other" };
    if (out.tesseract === false)
      reading.notes.push("Counters were not read: Tesseract is not installed on this PC.");

    if (!this.deps.send) {
      await this.deps.notify(
        `${reading.weaponName}: ${fieldsText(reading)}`,
        "Not sent: set QUESTLINE_URL and QUESTLINE_TOKEN.",
      );
      return { kind: "local", reading };
    }
    const result = await this.deps.send({
      game: "mw4",
      source,
      imageHash,
      capturedAt: now.toISOString(),
      screen,
    });
    if (!result.ok) {
      await this.deps.notify(`${reading.weaponName}: not sent`, result.error);
      return { kind: "failed", reading, error: result.error };
    }
    if ("skipped" in result) return { kind: "other" };
    if (result.created)
      await this.deps.notify(
        `${reading.weaponName}: ${fieldsText(reading)}`,
        "Check and apply it on Questline's camo page.",
      );
    return { kind: "sent", reading, created: result.created };
  }
}

/** Posts a reading with the device token. */
export async function postReading(
  url: string,
  token: string,
  body: ReadingBody,
): Promise<SendResult> {
  try {
    const res = await fetch(`${url}/api/readings`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
    if (res.status === 401) return { ok: false, error: "Questline refused the device token." };
    if (!res.ok) return { ok: false, error: `Questline answered ${res.status}.` };
    const json = (await res.json()) as { created?: boolean; skipped?: string };
    return json.skipped
      ? { ok: true, skipped: json.skipped }
      : { ok: true, created: !!json.created };
  } catch (e) {
    return {
      ok: false,
      error: `Questline could not be reached (${e instanceof Error ? e.message : e}).`,
    };
  }
}
