import Link from "next/link";
import { PageHead } from "@/components/PageHead";
import { Shell } from "@/components/Shell";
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

export const dynamic = "force-dynamic";

/**
 * Questline Link's download (5.16.1): the jar of the mod's current version, from its GitHub release,
 * and how to put it on a server and on a player's game.
 */
export default async function ModDownloadPage() {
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
      <PageHead kicker="Module · All the Mons" title="Questline " accent="Link">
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
                ? "Dans le dossier mods de votre instance All the Mons (dans votre launcher : Ouvrir le dossier, puis mods). Facultatif, mais sans lui pas de HUD ni de fantômes visibles."
                : "To the mods folder of your All the Mons instance (in your launcher: Open folder, then mods). Optional, but without it there is no HUD and ghosts do not show."}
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
