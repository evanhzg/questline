// Words on the site in English and French (5.3). The site was English only; text added from 5.3 on
// lives here, in both languages, and the page picks one from the browser's language (Accept-Language).
// French must have every English key with the same {placeholders}: i18n.test.ts checks it.

export const SITE_LANGS = ["en", "fr"] as const;
export type SiteLang = (typeof SITE_LANGS)[number];

const en = {
  "mc.title": "Minecraft players",
  "mc.about":
    "Link your Minecraft player to Questline on a server that runs the Questline Link mod: quests you finish there are marked here, and /ql answers in chat (/ql next, /ql done, /ql skip, /ql ask, /ql where). The server needs a Minecraft server token from Devices and tokens.",
  "mc.none": "No player linked yet.",
  "mc.linked": "Linked on {date}.",
  "mc.unlink": "Unlink",
  "mc.code.title": "Link a player",
  "mc.code.help": "Make a code, then type it in game within 10 minutes.",
  "mc.code.make": "Make a code",
  "mc.code.fresh": "Your code",
  "mc.code.type": "Type this in game before {time}. It works once:",
  "mc.code.done": "Done",
  "mc.error": "That did not work. Try again.",
} as const;

export type MessageKey = keyof typeof en;

const fr: Record<MessageKey, string> = {
  "mc.title": "Joueurs Minecraft",
  "mc.about":
    "Reliez votre joueur Minecraft à Questline sur un serveur qui a le mod Questline Link : les quêtes que vous y terminez sont cochées ici, et /ql répond dans le chat (/ql next, /ql done, /ql skip, /ql ask, /ql where). Le serveur a besoin d'un jeton de serveur Minecraft, à faire dans « Devices and tokens ».",
  "mc.none": "Aucun joueur relié pour l'instant.",
  "mc.linked": "Relié le {date}.",
  "mc.unlink": "Délier",
  "mc.code.title": "Relier un joueur",
  "mc.code.help": "Faites un code, puis tapez-le en jeu dans les 10 minutes.",
  "mc.code.make": "Faire un code",
  "mc.code.fresh": "Votre code",
  "mc.code.type": "Tapez ceci en jeu avant {time}. Il ne sert qu'une fois :",
  "mc.code.done": "OK",
  "mc.error": "Cela n'a pas marché. Réessayez.",
};

export const MESSAGES: Record<SiteLang, Record<MessageKey, string>> = { en, fr };

/** The first of the browser's languages the site has, or English. */
export function langFrom(acceptLanguage: string | null | undefined): SiteLang {
  const wanted = (acceptLanguage ?? "")
    .split(",")
    .map((part) => {
      const [tag = "", ...params] = part.trim().split(";");
      const q = params.map((p) => /^\s*q=([\d.]+)/.exec(p)?.[1]).find(Boolean);
      return { lang: tag.trim().toLowerCase().split("-")[0]!, q: q ? Number(q) : 1 };
    })
    .filter((w) => w.lang && w.q > 0)
    .sort((a, b) => b.q - a.q);
  return (
    wanted.map((w) => w.lang).find((l): l is SiteLang => SITE_LANGS.includes(l as SiteLang)) ?? "en"
  );
}

/** A message in the language, with its {placeholders} filled. */
export function t(lang: SiteLang, key: MessageKey, vars: Record<string, string | number> = {}) {
  return MESSAGES[lang][key].replace(/\{(\w+)\}/g, (m, name: string) =>
    name in vars ? String(vars[name]) : m,
  );
}

/** The {placeholders} of a message, for the test that French and English match. */
export const placeholders = (text: string) =>
  [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
