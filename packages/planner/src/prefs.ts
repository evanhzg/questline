// Preferences (4.1): how the site looks and opens. Per account, so a phone and a PC agree. Pure:
// the page and the API read and check them here. The time zone is not here: it is `Account.timezone`,
// which the planner already reads.

export const THEMES = ["moss", "parchment"] as const;
export type Theme = (typeof THEMES)[number];

/** Where Questline opens: a path on this site. */
export const START_PAGES = [
  { href: "/", label: "Home" },
  { href: "/now", label: "Now" },
  { href: "/planner", label: "Planner" },
  { href: "/todo", label: "Quests" },
  { href: "/gta6", label: "GTA 6" },
  { href: "/camos", label: "Camos" },
  { href: "/atmons", label: "All the Mons" },
  { href: "/mc/vanilla", label: "Minecraft Vanilla" },
  { href: "/mc/atm10tts", label: "ATM10: To The Sky" },
  { href: "/mc/homestead", label: "Homestead" },
  { href: "/mc/allofcreate", label: "All of Create" },
  { href: "/progress", label: "Roadmap" },
] as const;

/** The games a tracker page exists for. Hiding one removes it from the menu and from Home. */
export const GAMES = [
  { key: "mw4", label: "COD MW4", href: "/camos" },
  { key: "gta6", label: "GTA 6", href: "/gta6" },
  { key: "atmons", label: "All the Mons", href: "/atmons" },
  { key: "vanilla", label: "Minecraft Vanilla", href: "/mc/vanilla" },
  { key: "atm10tts", label: "ATM10: To The Sky", href: "/mc/atm10tts" },
  { key: "homestead", label: "Homestead", href: "/mc/homestead" },
  { key: "allofcreate", label: "All of Create", href: "/mc/allofcreate" },
] as const;
export type GameKey = (typeof GAMES)[number]["key"];

/** The site's language for the text that has a translation (5.5): the quest book. English is the default. */
export const LANGUAGES = [
  { key: "en", label: "English" },
  { key: "fr", label: "Français" },
] as const;
export type Language = (typeof LANGUAGES)[number]["key"];

export const CLOCKS = ["24h", "12h"] as const;
export const DATE_ORDERS = ["dmy", "mdy", "ymd"] as const;

export interface Prefs {
  theme: Theme;
  startPage: string;
  /** Games kept out of the menu and Home; their pages still open by address. */
  hiddenGames: GameKey[];
  clock: (typeof CLOCKS)[number];
  dateOrder: (typeof DATE_ORDERS)[number];
  language: Language;
  /** Friends see a dot while you have Questline open (7.7). Off: they never see when you were on. */
  showOnline: boolean;
  /** When you last looked at what friends share (7.7): newer shares are news. Empty: never. */
  friendsSeenAt: string;
}

export const DEFAULT_PREFS: Prefs = {
  theme: "moss",
  startPage: "/",
  hiddenGames: [],
  clock: "24h",
  dateOrder: "dmy",
  language: "en",
  showOnline: true,
  friendsSeenAt: "",
};

export class PrefsError extends Error {}

/** Checks a full set of preferences; throws PrefsError with a reason the page can show. */
export function checkPrefs(p: Prefs): Prefs {
  if (!THEMES.includes(p.theme)) throw new PrefsError("The theme is moss or parchment.");
  if (!START_PAGES.some((s) => s.href === p.startPage))
    throw new PrefsError("That start page is not one of the pages.");
  if (!Array.isArray(p.hiddenGames) || p.hiddenGames.some((g) => !GAMES.some((x) => x.key === g)))
    throw new PrefsError("Unknown game.");
  if (!CLOCKS.includes(p.clock)) throw new PrefsError("The clock is 24-hour or 12-hour.");
  if (!DATE_ORDERS.includes(p.dateOrder)) throw new PrefsError("Unknown date order.");
  if (!LANGUAGES.some((l) => l.key === p.language)) throw new PrefsError("Unknown language.");
  if (typeof p.showOnline !== "boolean") throw new PrefsError("Showing you online is on or off.");
  if (
    typeof p.friendsSeenAt !== "string" ||
    (p.friendsSeenAt !== "" && Number.isNaN(Date.parse(p.friendsSeenAt)))
  )
    throw new PrefsError("Unknown time.");
  const hidden = [...new Set(p.hiddenGames)];
  // A start page on a hidden game would open a page the menu hides.
  const game = GAMES.find((g) => g.href === p.startPage);
  if (game && hidden.includes(game.key)) throw new PrefsError("The start page is a hidden game.");
  return { ...p, hiddenGames: hidden };
}

/** Stored preferences over the defaults, field by field. */
export function readPrefs(raw: unknown): Prefs {
  const out: Prefs = { ...DEFAULT_PREFS };
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  const o = raw as Record<string, unknown>;
  for (const key of Object.keys(DEFAULT_PREFS) as (keyof Prefs)[]) {
    if (!(key in o)) continue;
    try {
      Object.assign(out, checkPrefs({ ...out, [key]: o[key] } as Prefs));
    } catch {
      // Keep the default for this field.
    }
  }
  return out;
}

const pad = (n: number) => String(n).padStart(2, "0");

/** A clock time from minutes since midnight, in the chosen clock. */
export function formatMinutes(minute: number, clock: Prefs["clock"]): string {
  const h = Math.floor(minute / 60) % 24;
  const m = minute % 60;
  if (clock === "24h") return `${pad(h)}:${pad(m)}`;
  return `${h % 12 || 12}:${pad(m)} ${h < 12 ? "am" : "pm"}`;
}

/** A calendar day ("2026-12-09") in the chosen order. */
export function formatDay(day: string, order: Prefs["dateOrder"]): string {
  const [y, m, d] = day.split("-");
  if (!y || !m || !d) return day;
  return order === "ymd" ? `${y}-${m}-${d}` : order === "mdy" ? `${m}/${d}/${y}` : `${d}/${m}/${y}`;
}
