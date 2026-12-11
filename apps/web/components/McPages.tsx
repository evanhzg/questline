// Shared server views for every Minecraft pack (5.17): All the Mons (/atmons/...) and Vanilla,
// ATM10 TTS, Homestead, All of Create (/mc/<pack>/...), plus the shared Questline Link mod page.
import Link from "next/link";
import { notFound } from "next/navigation";
import { mcPack, type Build, type McPackKey, type Walkthrough } from "@questline/minecraft";
import { itemNames, loadBuilds } from "@questline/minecraft/builds-store";
import { structureKeys } from "@questline/minecraft/structures-store";
import { loadWalkthrough } from "@questline/minecraft/walkthrough-store";
import { AtmonsBookView } from "@/components/AtmonsBook";
import { BuildsView } from "@/components/BuildsView";
import { PageHead } from "@/components/PageHead";
import { Shell } from "@/components/Shell";
import { SituationCard } from "@/components/SituationCard";
import { StructureReview } from "@/components/StructureReview";
import { StructureUpload } from "@/components/StructureUpload";
import { StructureViewer } from "@/components/StructureViewer";
import { TranslationProgress } from "@/components/TranslationProgress";
import { WalkthroughView, type StepBuild } from "@/components/WalkthroughView";
import { atmonsBook, atmonsChapter, atmonsDone } from "@/lib/atmons";
import { currentGamePack, questRoute } from "@/lib/atmons-route";
import { packTexts, translationStatus } from "@/lib/atmons-text";
import { acceptedNotYetPublished, stepRefs, waitingBuilds } from "@/lib/builds";
import { buildHref, modelHref, stepHref, type StepRef } from "@/lib/builds-view";
import { db } from "@/lib/db";
import { listLinks } from "@/lib/mclink";
import {
  modJar,
  modJarPublished,
  modJarUrl,
  modRelease,
  modReleaseUrl,
  modReleasesUrl,
} from "@/lib/mod-download";
import { signedIn } from "@/lib/page";
import { loadPrefs } from "@/lib/prefs";
import { situationViews } from "@/lib/situation";
import {
  lastUpload,
  loadStructureView,
  maySendStructures,
  structureView,
  waitingStructures,
} from "@/lib/structures";
import { loadTailored } from "@/lib/tailor";

export async function McBookPage({
  packKey,
  searchParams,
}: {
  packKey: McPackKey;
  searchParams: Promise<{ chapter?: string }>;
}) {
  const def = mcPack(packKey);
  if (!def) notFound();
  const { accountId, socketToken } = await signedIn();
  const lang = (await loadPrefs(db(), accountId)).prefs.language;
  const fr = lang === "fr";
  const book = await atmonsBook(db(), packKey, lang);
  const { chapter: wanted } = await searchParams;
  const pack = book && !wanted ? await currentGamePack(db(), packKey) : null;
  const [done, chapter, route, translation, situation] = book
    ? await Promise.all([
        atmonsDone(db(), accountId, book.pack.id, packKey),
        wanted ? atmonsChapter(db(), book, wanted, lang) : null,
        pack ? questRoute(db(), accountId, pack, { limit: 6 }) : null,
        // The French translation's progress, on the chapter list (5.5.1).
        pack ? translationStatus(db(), accountId, pack.id, "fr") : null,
        // What Questline Link last reported about your players (5.9), on the chapter list.
        pack ? situationViews(db(), accountId, (ids) => itemNames(db(), pack.id, ids)) : [],
      ])
    : [[], null, null, null, []];

  const head =
    def.kind === "vanilla"
      ? fr
        ? { title: "Pro", accent: "grès" }
        : { title: "Advance", accent: "ments" }
      : fr
        ? { title: "Livre de ", accent: "quêtes" }
        : { title: "Quest ", accent: "book" };

  return (
    <Shell accountId={accountId} socketToken={socketToken}>
      <PageHead kicker={`Module · ${def.name}`} title={head.title} accent={head.accent}>
        {book && (
          <Link className="btn ghost" href={`${def.href}/walkthrough`}>
            {fr ? "Guide" : "Walkthrough"}
          </Link>
        )}
      </PageHead>
      {situation.length > 0 && <SituationCard views={situation} now={Date.now()} />}
      {book ? (
        <AtmonsBookView
          // A new chapter or pack starts from what the server read.
          key={`${book.pack.id}:${chapter?.chapter.id ?? ""}`}
          book={book}
          chapter={chapter}
          route={route}
          translation={translation}
          missing={!!wanted && !chapter}
          initialDone={done}
          socketToken={socketToken}
          packKey={packKey}
          baseHref={def.href}
        />
      ) : (
        <p className="summary">
          {def.kind === "vanilla" ? (
            <>
              The {def.name} advancements are not loaded on this server yet. Import them with{" "}
              <code>pnpm --filter @questline/minecraft quests:import -- --pack vanilla</code>.
            </>
          ) : (
            <>
              The {def.name} quest book is not loaded on this server yet. It is imported from the
              pack&apos;s files (<code>quests:import -- --pack {packKey}</code>, deploy/README.md,
              &quot;Minecraft quest book&quot;).
            </>
          )}
        </p>
      )}
    </Shell>
  );
}

/** For you (5.10) opens first; Default is the walkthrough as written, the same for everyone (5.7). */
function ViewSwitch({
  view,
  lang,
  baseHref,
}: {
  view: "for-you" | "default";
  lang: "en" | "fr";
  baseHref: string;
}) {
  const fr = lang === "fr";
  return (
    <nav className="tabs" aria-label={fr ? "Vue du guide" : "Walkthrough view"}>
      <Link href={`${baseHref}/walkthrough`} aria-current={view === "for-you" ? "page" : undefined}>
        {fr ? "Pour vous" : "For you"}
      </Link>
      <Link
        href={`${baseHref}/walkthrough?view=default`}
        aria-current={view === "default" ? "page" : undefined}
      >
        {fr ? "Par défaut" : "Default"}
      </Link>
    </nav>
  );
}

export async function McWalkthroughPage({
  packKey,
  searchParams,
}: {
  packKey: McPackKey;
  searchParams: Promise<{ step?: string | string[]; view?: string | string[] }>;
}) {
  const def = mcPack(packKey);
  if (!def) notFound();
  const { accountId, socketToken } = await signedIn();
  const { step, view: asked } = await searchParams;
  // A build's "pays off at" link names a step of the default walkthrough.
  const view = asked === "default" || typeof step === "string" ? "default" : "for-you";
  const lang = (await loadPrefs(db(), accountId)).prefs.language;
  const fr = lang === "fr";
  const pack = await currentGamePack(db(), packKey);
  // The walkthrough and the builds library are shared pack data; the quests done, the route and the
  // AI's changes are this account's own.
  const [walkthrough, tailored, done, library, translation, models, links] = pack
    ? await Promise.all([
        view === "default"
          ? (async () => {
              const texts = lang !== "en" ? await packTexts(db(), pack.id, lang) : undefined;
              return loadWalkthrough(db(), pack.id, lang, { texts });
            })()
          : null,
        view === "for-you" ? loadTailored(db(), accountId, pack, lang) : null,
        atmonsDone(db(), accountId, pack.id, packKey),
        loadBuilds(db(), pack.id),
        lang !== "en" ? translationStatus(db(), accountId, pack.id, lang) : null,
        // Which builds have a 3D model, and who can get one as a ghost in game (5.16).
        structureKeys(db(), pack.id),
        listLinks(db(), accountId),
      ])
    : [null, null, [], [], null, new Set<string>(), []];
  const builds: Record<string, StepBuild[]> = {};
  for (const b of library)
    (builds[b.step] ??= []).push({
      key: b.key,
      title: b.title,
      kind: b.kind,
      model: models.has(b.key),
    });
  const players = [...new Set(links.map((l) => l.playerName))];
  // For you goes through the same view: its runs of steps stand for chapters.
  const shown: Walkthrough | null = tailored
    ? {
        format: 1,
        ...(tailored.tailored.packVersion ? { packVersion: tailored.tailored.packVersion } : {}),
        chapters: tailored.tailored.segments,
        counts: {
          chapters: tailored.tailored.segments.length,
          steps: tailored.tailored.counts.steps,
          quests: tailored.tailored.segments.reduce((n, s) => n + s.quests, 0),
          details: 0,
        },
        sources: [],
      }
    : walkthrough;

  return (
    <Shell accountId={accountId} socketToken={socketToken}>
      <PageHead
        kicker={`Module · ${def.name}`}
        title={fr ? "Gui" : "Walk"}
        accent={fr ? "de" : "through"}
      >
        <Link className="btn ghost" href={`${def.href}/builds`}>
          {fr ? "Constructions" : "Builds"}
        </Link>
        <Link className="btn ghost" href={def.href}>
          {def.bookLabel[lang]}
        </Link>
      </PageHead>
      {shown ? (
        <>
          <ViewSwitch view={view} lang={lang} baseHref={def.href} />
          {translation && (
            <TranslationProgress initial={translation} lang={lang} packKey={packKey} />
          )}
          <WalkthroughView
            key={`${pack?.id}:${view}:${lang}`}
            walkthrough={shown}
            initialDone={done}
            socketToken={socketToken}
            builds={builds}
            players={players}
            initialStep={typeof step === "string" ? step : undefined}
            lang={lang}
            packKey={packKey}
            baseHref={def.href}
            tailored={
              tailored
                ? {
                    skipped: tailored.tailored.skipped,
                    counts: tailored.tailored.counts,
                    goal: tailored.goal,
                    player: tailored.player,
                  }
                : undefined
            }
          />
        </>
      ) : (
        <p className="summary">
          {fr ? (
            <>
              Aucun guide n&apos;est encore chargé sur ce serveur pour {def.name}. Il est généré
              lors de l&apos;import (<code>quests:import -- --pack {packKey}</code>,
              deploy/README.md). En attendant, la page{" "}
              <Link href={def.href}>{def.bookLabel.fr.toLowerCase()}</Link> liste toute la
              progression.
            </>
          ) : (
            <>
              No walkthrough is loaded on this server yet for {def.name}. It is written when the
              pack is imported (<code>quests:import -- --pack {packKey}</code>, deploy/README.md).
              Until then, the <Link href={def.href}>{def.bookLabel.en.toLowerCase()}</Link> page has
              every entry.
            </>
          )}
        </p>
      )}
    </Shell>
  );
}

export async function McBuildsPage({ packKey }: { packKey: McPackKey }) {
  const def = mcPack(packKey);
  if (!def) notFound();
  const { accountId, socketToken } = await signedIn();
  const pack = await currentGamePack(db(), packKey);
  // The library is shared pack data; the drafts waiting for review are this account's own.
  const [builds, waiting, onTheirWay, steps, models, owner, newModels] = pack
    ? await Promise.all([
        loadBuilds(db(), pack.id),
        waitingBuilds(db(), accountId, pack.id),
        acceptedNotYetPublished(db(), accountId, pack.id),
        stepRefs(db(), pack.id),
        structureKeys(db(), pack.id),
        maySendStructures(db(), accountId),
        waitingStructures(db(), accountId, pack.id),
      ])
    : [[], [], [], {} as Record<string, StepRef>, new Set<string>(), false, []];

  return (
    <Shell accountId={accountId} socketToken={socketToken}>
      <PageHead kicker={`Module · ${def.name}`} title="Bui" accent="lds">
        <Link className="btn ghost" href={`${def.href}/walkthrough`}>
          Walkthrough
        </Link>
      </PageHead>
      {newModels.length > 0 && (
        <section className="structure-waiting">
          <h2>3D models from the AI, waiting for you</h2>
          <ul>
            {newModels.map((m) => (
              <li key={m.id}>
                <Link href={modelHref(m.key, def.href)}>{m.title}</Link>{" "}
                <small>
                  {m.replaces === "row"
                    ? "in place of its machines in a row"
                    : m.replaces === "drawn"
                      ? "in place of the model Questline drew"
                      : "it has no model yet"}
                  , {m.blocks.toLocaleString("en-US")} blocks
                </small>
              </li>
            ))}
          </ul>
        </section>
      )}
      {pack ? (
        <BuildsView
          builds={builds}
          waiting={waiting}
          onTheirWay={onTheirWay}
          steps={steps}
          models={[...models]}
          owner={owner}
          baseHref={def.href}
        />
      ) : (
        <p className="summary">
          No quest book is loaded on this server yet for {def.name}, so there is no walkthrough to
          tie builds to (<code>quests:import -- --pack {packKey}</code>, deploy/README.md).
        </p>
      )}
    </Shell>
  );
}

/** A library build in 3D (5.11): the viewer, what to gather, and the written steps beside it. */
export async function McBuildDetailPage({
  packKey,
  buildKey,
}: {
  packKey: McPackKey;
  buildKey: string;
}) {
  const def = mcPack(packKey);
  if (!def) notFound();
  const { accountId, socketToken } = await signedIn();
  const pack = await currentGamePack(db(), packKey);
  if (!pack) notFound();
  const row = await db().packBuild.findUnique({
    where: { packId_key: { packId: pack.id, key: buildKey } },
    select: { content: true },
  });
  if (!row) notFound();
  const build = row.content as unknown as Build;
  const [view, owner, steps] = await Promise.all([
    loadStructureView(db(), pack.id, buildKey),
    maySendStructures(db(), accountId),
    stepRefs(db(), pack.id),
  ]);
  const [upload, waiting] = owner
    ? await Promise.all([
        lastUpload(db(), accountId, pack.id, buildKey),
        waitingStructures(db(), accountId, pack.id),
      ])
    : [null, []];
  // The AI's model of this build waiting for the owner (5.12), drawn the same way.
  const proposed = waiting.find((w) => w.key === buildKey) ?? null;
  const proposedView = proposed
    ? await structureView(db(), pack.id, {
        structure: proposed.structure,
        source: "ai",
        updatedAt: new Date(proposed.createdAt),
      })
    : null;
  const where = steps[build.step];
  // The head shows the title's last word in italic.
  const words = build.title.split(" ");
  const accent = words.pop() ?? "";

  return (
    <Shell accountId={accountId} socketToken={socketToken}>
      <PageHead kicker={`${def.short} · in 3D`} title={words.join(" ")} accent={accent}>
        <Link className="btn ghost" href={buildHref(buildKey, def.href)}>
          All builds
        </Link>
      </PageHead>
      <p className="summary">{build.summary}</p>
      {where && (
        <p className="hint">
          Pays off at <Link href={stepHref(where.step, def.href)}>{where.title}</Link>
        </p>
      )}
      {proposed && proposedView && (
        <section className="structure-proposed">
          <h2>The AI&apos;s 3D model, waiting for you</h2>
          <p className="hint">
            {proposed.about} {proposed.blocks.toLocaleString("en-US")} blocks,{" "}
            {proposed.size.join(" × ")}. Checked: only the pack&apos;s blocks, no creative or admin
            block, every machine placed.{" "}
            {view
              ? "Accepting it replaces the model below; your own file or capture always wins over it."
              : "Accepting it shows it here for everyone."}
          </p>
          <div className="build-3d">
            <div>
              <StructureViewer view={proposedView} packId={pack.id} title={build.title} />
            </div>
            <aside className="build-side">
              <StructureReview id={proposed.id} />
              {proposedView.materials.length > 0 && (
                <>
                  <h2>It uses</h2>
                  <ul className="build-materials">
                    {proposedView.materials.map((m) => (
                      <li key={m.item}>
                        {m.count} × {m.name}
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </aside>
          </div>
        </section>
      )}
      <div className="build-3d">
        <div>
          {view ? (
            <>
              <StructureViewer view={view} packId={pack.id} title={build.title} />
              <small className="wt-source">
                {view.source === "library" && view.structure.credit ? (
                  <>
                    A real build from{" "}
                    <a href={view.structure.credit.url} rel="noopener noreferrer" target="_blank">
                      {view.structure.credit.work}
                    </a>{" "}
                    by {view.structure.credit.by} ({view.structure.credit.licence}). Your parts list
                    may differ.
                  </>
                ) : view.source === "ai" ? (
                  "Drawn by the AI from the build's parts, checked against the pack's blocks and accepted by the owner: a guide to the layout."
                ) : view.source === "generated" ? (
                  "Drawn by Questline from the build's parts: a guide to the layout, not a copy of a real build."
                ) : view.source === "capture" ? (
                  "Captured in game."
                ) : (
                  "From a structure file."
                )}
              </small>
              <p className="ghost-hint">
                In game, <code>/ql ghost {buildKey}</code> places it as a see-through guide only you
                see; a storage linked to it builds it from what it holds.
              </p>
            </>
          ) : (
            <p className="summary">
              No 3D model of this build yet.
              {owner
                ? " Send one below: a structure file, or a capture from the game."
                : " The owner adds them."}
            </p>
          )}
          {owner && (
            <section className="structure-send">
              <h2>{view ? "Replace the 3D model" : "Add the 3D model"}</h2>
              {upload && (
                <p className={upload.status === "rejected" ? "error" : "hint"} role="status">
                  {upload.status === "pending"
                    ? `Your ${upload.source === "capture" ? "capture" : "file"} is waiting for the runner's next look.`
                    : `Your last ${upload.source === "capture" ? "capture" : "file"} was turned down: ${upload.note}.`}
                </p>
              )}
              <StructureUpload build={buildKey} replace={Boolean(view)} packKey={packKey} />
              <p className="hint">
                Or in game, as an operator with Questline Link: stand on one corner and type{" "}
                <code>/ql capture pos1</code>, on the opposite corner <code>/ql capture pos2</code>,
                then <code>/ql capture {buildKey}</code>. A box up to 64 blocks a side.
              </p>
            </section>
          )}
        </div>
        <aside className="build-side">
          {view && view.materials.length > 0 && (
            <>
              <h2>To gather</h2>
              <ul className="build-materials">
                {view.materials.map((m) => (
                  <li key={m.item}>
                    {m.count} × {m.name}
                  </li>
                ))}
              </ul>
              <small className="wt-source">Every block in the model, counted.</small>
            </>
          )}
          <h2>Build it</h2>
          <ol>
            {build.steps.map((s, i) => (
              <li key={i}>{s}</li>
            ))}
          </ol>
        </aside>
      </div>
    </Shell>
  );
}

/**
 * Questline Link's download (5.16.1, shared across Minecraft packs in 5.17): the jar of the mod's
 * current version, from its GitHub release, and how to put it on a server and on a player's game.
 */
export async function McModDownloadPage() {
  const { accountId, socketToken } = await signedIn();
  const mod = modRelease();
  const [prefs, links, published] = await Promise.all([
    loadPrefs(db(), accountId),
    listLinks(db(), accountId),
    modJarPublished(mod.version),
  ]);
  const fr = prefs.prefs.language === "fr";
  const players = [...new Set(links.map((l) => l.playerName))];

  return (
    <Shell accountId={accountId} socketToken={socketToken}>
      <PageHead kicker="Module · Minecraft" title="Questline " accent="Link">
        <Link className="btn ghost" href="/atmons/walkthrough">
          {fr ? "Guide" : "Walkthrough"}
        </Link>
      </PageHead>

      <section className="mod-download" aria-labelledby="mod-get">
        <p className="mod-kicker mono">
          {fr ? "Version" : "Version"} {mod.version} · Minecraft {mod.minecraft} · NeoForge{" "}
          {mod.neoforge}+
        </p>
        <h2 id="mod-get">
          {fr
            ? "Vos quêtes, le guide et les fantômes de constructions, dans le jeu."
            : "Your quests, the walkthrough and build ghosts, in the game."}
        </h2>
        <p className="summary">
          {fr
            ? "Questline Link marque vos quêtes FTB terminées sur Questline, répond à /ql (étape suivante, où trouver un objet, questions à l'IA) et place les fantômes des constructions du guide. Sur votre propre jeu, il ajoute le HUD (touche H) et dessine les fantômes."
            : "Questline Link marks the FTB quests you finish on Questline, answers /ql (next step, where to find an item, questions for the AI) and places the ghosts of the walkthrough's builds. On your own game it adds the HUD (H key) and draws the ghosts."}
        </p>
        <div className="mod-actions">
          {published === false ? (
            <p className="hint" role="status">
              {fr
                ? `La version ${mod.version} est en cours de publication : elle sera là dans quelques minutes.`
                : `Version ${mod.version} is being published: it will be here in a few minutes.`}{" "}
              <a href={modReleasesUrl()}>{fr ? "Versions précédentes" : "Earlier versions"}</a>
            </p>
          ) : (
            <a className="btn" href={modJarUrl(mod.version)} download>
              {fr ? "Télécharger" : "Download"} {modJar(mod.version)}
            </a>
          )}
          <a className="btn ghost" href={modReleaseUrl(mod.version)}>
            {fr ? "Notes de version" : "Release notes"}
          </a>
          <a href={modReleasesUrl()}>{fr ? "Toutes les versions" : "Every version"}</a>
        </div>
        <p className="hint">
          {fr
            ? "Le fichier vient de la page des versions GitHub de Questline, construit à partir du code publié. Il ne lit jamais la mémoire du jeu : seulement les événements de NeoForge et de FTB Quests."
            : "The file comes from Questline's GitHub releases, built from the published code. It never reads the game's memory: only NeoForge's and FTB Quests' events."}
        </p>
      </section>

      <section aria-labelledby="mod-player">
        <div className="section-head">
          <h2 id="mod-player">
            <em>{fr ? "Sur votre jeu" : "On your game"}</em>
          </h2>
          <span className="mono">{fr ? "chaque joueur" : "each player"}</span>
        </div>
        <ol className="mod-steps">
          <li>
            <b>{fr ? "Ajoutez le fichier" : "Add the file"}</b>
            <span>
              {fr
                ? "Dans le dossier mods de votre instance Minecraft (All the Mons, ATM10 TTS, Homestead, All of Create… Dans votre launcher : Ouvrir le dossier, puis mods). Facultatif, mais sans lui pas de HUD ni de fantômes visibles."
                : "To the mods folder of your Minecraft instance (All the Mons, ATM10 TTS, Homestead, All of Create… In your launcher: Open folder, then mods). Optional, but without it there is no HUD and ghosts do not show."}
            </span>
          </li>
          <li>
            <b>{fr ? "Rejoignez le serveur" : "Join the server"}</b>
            <span>
              {fr
                ? "Le serveur doit avoir la même version, ou une plus récente."
                : "The server needs the same version, or a newer one."}
            </span>
          </li>
          <li>
            <b>{fr ? "Reliez votre joueur" : "Link your player"}</b>
            <span>
              {players.length > 0 ? (
                fr ? (
                  <>
                    Déjà relié : {players.join(", ")}.{" "}
                    <Link href="/settings#minecraft">Gérer les joueurs</Link>
                  </>
                ) : (
                  <>
                    Already linked: {players.join(", ")}.{" "}
                    <Link href="/settings#minecraft">Manage players</Link>
                  </>
                )
              ) : fr ? (
                <>
                  Dans <Link href="/settings#minecraft">Settings › Joueurs Minecraft</Link>, appuyez
                  sur Faire un code, puis tapez <code>/ql link &lt;code&gt;</code> en jeu dans les
                  10 minutes.
                </>
              ) : (
                <>
                  In <Link href="/settings#minecraft">Settings › Minecraft players</Link>, press
                  Make a code, then type <code>/ql link &lt;code&gt;</code> in game within 10
                  minutes.
                </>
              )}
            </span>
          </li>
          <li>
            <b>{fr ? "Jouez" : "Play"}</b>
            <span>
              {fr ? (
                <>
                  <code>/ql</code> liste les commandes ; <code>/ql next</code> donne l&apos;étape
                  suivante ; le bouton Fantôme en jeu du{" "}
                  <Link href="/atmons/walkthrough">guide</Link> place une construction là où vous
                  regardez.
                </>
              ) : (
                <>
                  <code>/ql</code> lists the commands; <code>/ql next</code> gives the next step;
                  the Ghost in game button of the{" "}
                  <Link href="/atmons/walkthrough">walkthrough</Link> places a build where you look.
                </>
              )}
            </span>
          </li>
        </ol>
      </section>

      <section aria-labelledby="mod-server">
        <div className="section-head">
          <h2 id="mod-server">
            <em>{fr ? "Sur le serveur" : "On the server"}</em>
          </h2>
          <span className="mono">{fr ? "une fois" : "once"}</span>
        </div>
        <ol className="mod-steps">
          <li>
            <b>{fr ? "Ajoutez le fichier" : "Add the file"}</b>
            <span>
              {fr
                ? "Dans le dossier mods du serveur, en retirant l'ancienne version, puis redémarrez."
                : "To the server's mods folder, taking the old version out, then restart."}
            </span>
          </li>
          <li>
            <b>{fr ? "Créez un jeton" : "Make a token"}</b>
            <span>
              {fr ? (
                <>
                  Dans <Link href="/settings#account">Settings › Devices and tokens</Link>, type
                  Minecraft server.
                </>
              ) : (
                <>
                  In <Link href="/settings#account">Settings › Devices and tokens</Link>, kind
                  Minecraft server.
                </>
              )}
            </span>
          </li>
          <li>
            <b>{fr ? "Configurez" : "Configure"}</b>
            <span>
              {fr ? (
                <>
                  Dans <code>world/serverconfig/questline_link-server.toml</code>, mettez{" "}
                  <code>url</code> (l&apos;adresse de Questline) et <code>token</code>, puis
                  redémarrez. Ce fichier contient un secret : ne le partagez pas.
                </>
              ) : (
                <>
                  In <code>world/serverconfig/questline_link-server.toml</code>, set{" "}
                  <code>url</code> (Questline&apos;s address) and <code>token</code>, then restart.
                  This file holds a secret: do not share it.
                </>
              )}
            </span>
          </li>
        </ol>
        <p className="hint">
          {fr
            ? "Une mise à jour : remplacez seulement le fichier, la configuration reste."
            : "To update: replace the file only; the configuration stays."}
        </p>
      </section>
    </Shell>
  );
}
