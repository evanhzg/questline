import { homedir } from "node:os";
import { join } from "node:path";

export type Config = {
  /** Where Questline runs, for example https://questline.example. Without it, readings stay local. */
  url?: string;
  /** A desktop-agent device token (pnpm --filter @questline/web device-token). */
  token?: string;
  /** Local folder for captures and the OCR log. */
  home: string;
  /** The capture key, for example Ctrl+F12. Empty turns the hotkey off. */
  hotkey: string;
  /** Tesseract's program, which reads the counters. */
  tesseract?: string;
  /** Screenshot folders to watch besides Steam's own. */
  folders: string[];
  /** Steam app ids to watch; empty watches every game's screenshots (other games are ignored). */
  steamApps: string[];
  /** CS2 demos (6.2): read them at all. */
  demos: boolean;
  /** Demo folders to watch besides Downloads and CS2's replays folder. */
  demoFolders: string[];
};

const list = (v: string | undefined) =>
  (v ?? "")
    .split(/[;,]/)
    .map((s) => s.trim())
    .filter(Boolean);

/** Settings come from the environment, as for the status-line script. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  return {
    url: env.QUESTLINE_URL?.replace(/\/+$/, "") || undefined,
    token: env.QUESTLINE_TOKEN || undefined,
    home: env.QUESTLINE_HOME || join(homedir(), ".questline"),
    hotkey: env.QUESTLINE_OCR_HOTKEY ?? "Ctrl+F12",
    tesseract: env.QUESTLINE_TESSERACT || undefined,
    folders: list(env.QUESTLINE_SCREENSHOTS),
    steamApps: list(env.QUESTLINE_STEAM_APPS),
    demos: !/^(0|off|false|no)$/i.test(env.QUESTLINE_CS2_DEMOS ?? ""),
    demoFolders: list(env.QUESTLINE_DEMOS),
  };
}
