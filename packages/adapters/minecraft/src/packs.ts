// Minecraft packs supported by Questline (5.17): All the Mons, Vanilla, ATM10 TTS, Homestead and
// All of Create. Pure metadata shared by the adapter, CLI scripts, runner and web app.

export const MC_PACK_KEYS = ["atmons", "vanilla", "atm10tts", "homestead", "allofcreate"] as const;
export type McPackKey = (typeof MC_PACK_KEYS)[number];

export type McPackDef = {
  key: McPackKey;
  /** Short label shown in navigation and tags. */
  short: string;
  /** Full display name. */
  name: string;
  /** KnowledgePack id prefix, e.g. "atmons-quests" or "vanilla-advancements". */
  packName: string;
  /** Website base path ("/atmons" for All the Mons, "/mc/<key>" for the other packs). */
  href: string;
  /** Icon name in the web navigation. */
  icon: McPackKey;
  /** Vanilla uses built-in advancements; modpacks import FTB Quests SNBT files. */
  kind: "ftbquests" | "vanilla";
  /** Label for the book / progression page. */
  bookLabel: { en: string; fr: string };
  /** Short description for empty states and AI prompts. */
  about: string;
};

export const MC_PACKS: readonly McPackDef[] = [
  {
    key: "atmons",
    short: "ATMons",
    name: "All the Mons",
    packName: "atmons-quests",
    href: "/atmons",
    icon: "atmons",
    kind: "ftbquests",
    bookLabel: { en: "Quest book", fr: "Livre de quêtes" },
    about:
      "All the Mons, a Minecraft NeoForge modpack built around Cobblemon with tech and magic mods",
  },
  {
    key: "vanilla",
    short: "Vanilla",
    name: "Minecraft Vanilla",
    packName: "vanilla-advancements",
    href: "/mc/vanilla",
    icon: "vanilla",
    kind: "vanilla",
    bookLabel: { en: "Advancements", fr: "Progrès" },
    about:
      "Minecraft Vanilla 1.21.1, tracked through its five advancement tabs and classic survival builds",
  },
  {
    key: "atm10tts",
    short: "ATM10 TTS",
    name: "ATM10: To The Sky",
    packName: "atm10tts-quests",
    href: "/mc/atm10tts",
    icon: "atm10tts",
    kind: "ftbquests",
    bookLabel: { en: "Quest book", fr: "Livre de quêtes" },
    about:
      "All the Mods 10: To The Sky, a skyblock kitchen-sink modpack with ex nihilo sieving, tech and magic",
  },
  {
    key: "homestead",
    short: "Homestead",
    name: "Homestead",
    packName: "homestead-quests",
    href: "/mc/homestead",
    icon: "homestead",
    kind: "ftbquests",
    bookLabel: { en: "Quest book", fr: "Livre de quêtes" },
    about: "Homestead, a cozy farming, building, cooking and exploration Minecraft modpack",
  },
  {
    key: "allofcreate",
    short: "All of Create",
    name: "All of Create",
    packName: "allofcreate-quests",
    href: "/mc/allofcreate",
    icon: "allofcreate",
    kind: "ftbquests",
    bookLabel: { en: "Quest book", fr: "Livre de quêtes" },
    about:
      "All of Create, a Create-centered Minecraft modpack focused on rotational kinetics, trains and contraptions",
  },
];

const BY_KEY = new Map<string, McPackDef>(MC_PACKS.map((p) => [p.key, p]));

export const isMcPackKey = (key: string): key is McPackKey => BY_KEY.has(key);

export function mcPack(key: string): McPackDef | undefined {
  return BY_KEY.get(key);
}

/** Route paths under a pack's base href. */
export const mcPaths = (pack: Pick<McPackDef, "href">) => ({
  book: pack.href,
  walkthrough: `${pack.href}/walkthrough`,
  builds: `${pack.href}/builds`,
  build: (key: string) => `${pack.href}/builds/${encodeURIComponent(key)}`,
});
