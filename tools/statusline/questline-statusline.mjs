#!/usr/bin/env node
// Claude Code status line that also feeds Questline.
// Claude Code runs this on every refresh and passes a JSON object on stdin; whatever is printed becomes the status line.
// Every changed reading goes to a local file. If QUESTLINE_URL and QUESTLINE_TOKEN are set, one reading a minute is posted too.
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

/** Epoch seconds, epoch milliseconds or an ISO string, to an ISO string. Null if it is none of those. */
export function toIso(value) {
  if (typeof value === "number" && Number.isFinite(value)) {
    const d = new Date(value < 1e12 ? value * 1000 : value);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  if (typeof value === "string" && value) {
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  return null;
}

/** The two windows from a status-line payload, or null before the session's first reply (no rate limits yet). */
export function readUsage(payload) {
  const five = payload?.rate_limits?.five_hour;
  const week = payload?.rate_limits?.seven_day;
  if (!five || !week) return null;
  const fiveHourResetsAt = toIso(five.resets_at);
  const weekResetsAt = toIso(week.resets_at);
  const fiveHourPct = Number(five.used_percentage);
  const weekPct = Number(week.used_percentage);
  if (
    !fiveHourResetsAt ||
    !weekResetsAt ||
    !Number.isFinite(fiveHourPct) ||
    !Number.isFinite(weekPct)
  )
    return null;
  const clamp = (n) => Math.min(100, Math.max(0, n));
  return {
    fiveHourPct: clamp(fiveHourPct),
    fiveHourResetsAt,
    weekPct: clamp(weekPct),
    weekResetsAt,
  };
}

/** True when two readings carry the same numbers, so the log can skip the repeat. */
export function sameReading(a, b) {
  return (
    !!a &&
    !!b &&
    a.fiveHourPct === b.fiveHourPct &&
    a.fiveHourResetsAt === b.fiveHourResetsAt &&
    a.weekPct === b.weekPct &&
    a.weekResetsAt === b.weekResetsAt
  );
}

export function line(payload, usage) {
  const model = payload?.model?.display_name ?? "Claude";
  if (!usage) return model;
  return `${model} | 5h ${Math.round(usage.fiveHourPct)}% | week ${Math.round(usage.weekPct)}%`;
}

async function main() {
  let payload = null;
  try {
    payload = JSON.parse(readFileSync(0, "utf8"));
  } catch {
    /* no or bad input: print a plain line below */
  }
  const usage = readUsage(payload);
  console.log(line(payload, usage));
  if (!usage) return;

  const dir = process.env.QUESTLINE_HOME ?? join(homedir(), ".questline");
  mkdirSync(dir, { recursive: true });
  const stamp = join(dir, "last-post");
  const now = Date.now();
  // Claude Code can run the script twice for one redraw: log a reading only when it changed.
  const lastFile = join(dir, "last-reading.json");
  let previous = null;
  try {
    previous = JSON.parse(readFileSync(lastFile, "utf8"));
  } catch {
    /* first reading */
  }
  if (!sameReading(previous, usage)) {
    appendFileSync(
      join(dir, "usage.jsonl"),
      `${JSON.stringify({ at: new Date(now).toISOString(), ...usage })}\n`,
    );
    writeFileSync(lastFile, JSON.stringify(usage));
  }

  const { QUESTLINE_URL: url, QUESTLINE_TOKEN: token } = process.env;
  if (!url || !token) return;
  let last = 0;
  try {
    last = Number(readFileSync(stamp, "utf8"));
  } catch {
    /* first post */
  }
  if (now - last < 60_000) return;
  writeFileSync(stamp, String(now));
  try {
    await fetch(new URL("/api/usage", url), {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify(usage),
      signal: AbortSignal.timeout(2000),
    });
  } catch {
    /* Questline unreachable: the local file still has the reading */
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) await main();
