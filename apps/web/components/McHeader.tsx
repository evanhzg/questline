// The top of every Minecraft page (5.17.1): the pack you are on, with its progress, the other packs you
// show one click away, and the pack's four sections as tiles with a figure each. It replaces the menu's
// list of packs and pages: the menu has one Minecraft entry.
import Link from "next/link";
import { mcPack, type McPackDef, type McPackKey } from "@questline/minecraft";
import { structureKeys } from "@questline/minecraft/structures-store";
import { asAccount } from "@questline/db";
import { currentGamePack } from "@/lib/atmons-route";
import { db } from "@/lib/db";
import { modRelease } from "@/lib/mod-download";
import { shownPacks } from "@/lib/nav";
import { Icon } from "./Icon";

export type McSection = "walkthrough" | "builds" | "book" | "mod";

export const sectionHref = (def: Pick<McPackDef, "key" | "href">, s: McSection) =>
  s === "walkthrough"
    ? `${def.href}/walkthrough`
    : s === "builds"
      ? `${def.href}/builds`
      : s === "book"
        ? def.href
        : `/minecraft/mod?pack=${def.key}`;

const fmt = (n: number, fr: boolean) =>
  fr ? String(n).replace(/\B(?=(\d{3})+(?!\d))/g, " ") : n.toLocaleString("en-US");

/** What the header shows of a pack: quests done of all, builds and how many have a model. */
async function packFigures(accountId: string, key: McPackKey) {
  const pack = await currentGamePack(db(), key);
  if (!pack) return null;
  const [done, builds, models] = await Promise.all([
    asAccount(db(), accountId, (tx) =>
      tx.progress.count({ where: { accountId, state: "done", node: { packId: pack.id } } }),
    ),
    db().packBuild.count({ where: { packId: pack.id } }),
    structureKeys(db(), pack.id),
  ]);
  return { done, quests: pack.content.counts.quests, builds, models: models.size };
}

function Ring({ part }: { part: number }) {
  const c = 2 * Math.PI * 15;
  return (
    <svg className="mc-ring" width="40" height="40" viewBox="0 0 36 36" aria-hidden="true">
      <circle cx="18" cy="18" r="15" />
      <circle
        cx="18"
        cy="18"
        r="15"
        className="on"
        strokeDasharray={c.toFixed(1)}
        strokeDashoffset={(c * (1 - Math.min(1, Math.max(0, part)))).toFixed(1)}
        transform="rotate(-90 18 18)"
      />
    </svg>
  );
}

export type PackFigures = Awaited<ReturnType<typeof packFigures>>;

export async function McHeader({
  packKey,
  section,
  accountId,
  hiddenGames,
  lang,
}: {
  packKey: McPackKey;
  section: McSection;
  accountId: string;
  hiddenGames: readonly string[];
  lang: "en" | "fr";
}) {
  return (
    <McHeaderView
      def={mcPack(packKey)!}
      figures={await packFigures(accountId, packKey)}
      others={shownPacks(hiddenGames).filter((p) => p.key !== packKey)}
      section={section}
      lang={lang}
      modVersion={modRelease().version}
    />
  );
}

/** The header itself, from its figures: no database here. */
export function McHeaderView({
  def,
  figures: f,
  others,
  section,
  lang,
  modVersion,
}: {
  def: McPackDef;
  figures: PackFigures;
  others: McPackDef[];
  section: McSection;
  lang: "en" | "fr";
  modVersion: string;
}) {
  const fr = lang === "fr";
  const part = f && f.quests ? f.done / f.quests : 0;
  const tiles: {
    s: McSection;
    label: string;
    icon: "roadmap" | "builds" | "book" | "download";
    sub: string;
  }[] = [
    {
      s: "walkthrough",
      label: fr ? "Guide" : "Walkthrough",
      icon: "roadmap",
      sub: f
        ? fr
          ? "Votre prochaine étape"
          : "Your next step"
        : fr
          ? "Pas encore chargé"
          : "Not loaded yet",
    },
    {
      s: "builds",
      label: fr ? "Constructions" : "Builds",
      icon: "builds",
      sub: f ? `${fmt(f.builds, fr)} · ${fmt(f.models, fr)} ${fr ? "en 3D" : "in 3D"}` : "—",
    },
    {
      s: "book",
      label: def.bookLabel[lang],
      icon: "book",
      sub: f ? `${fmt(f.done, fr)} ${fr ? "sur" : "of"} ${fmt(f.quests, fr)}` : "—",
    },
    { s: "mod", label: "Mod", icon: "download", sub: `Questline Link · v${modVersion}` },
  ];
  return (
    <header className="mc-head">
      <div className="mc-packs">
        <div className="mc-pack">
          <Ring part={part} />
          <span>
            <h1>{def.name}</h1>
            <small>
              {f
                ? `${Math.round(part * 100)}% · ${fmt(f.done, fr)} / ${fmt(f.quests, fr)} ${def.kind === "vanilla" ? (fr ? "progrès" : "advancements") : fr ? "quêtes" : "quests"}`
                : fr
                  ? "Pas encore chargé sur ce serveur"
                  : "Not loaded on this server yet"}
            </small>
          </span>
        </div>
        {others.length > 0 && (
          <nav className="mc-other" aria-label={fr ? "Autres packs" : "Other packs"}>
            {others.map((p) => (
              <Link key={p.key} href={sectionHref(p, section)}>
                <Icon name={p.icon} />
                {p.short}
              </Link>
            ))}
          </nav>
        )}
      </div>
      <nav className="mc-sections" aria-label={def.name}>
        {tiles.map((t) => (
          <Link
            key={t.s}
            href={sectionHref(def, t.s)}
            aria-current={t.s === section ? "page" : undefined}
          >
            <Icon name={t.icon} />
            <span>
              <b>{t.label}</b>
              <small>{t.sub}</small>
            </span>
          </Link>
        ))}
      </nav>
    </header>
  );
}
