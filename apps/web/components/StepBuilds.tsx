"use client";

// A walkthrough step's builds (5.16): each one in 3D on the spot, loaded only when opened, and a button
// that sends its ghost to your linked Minecraft player, where Questline Link places it where they look.
import dynamic from "next/dynamic";
import Link from "next/link";
import { useState } from "react";
import type { BuildKind } from "@questline/minecraft";
import { buildHref, kindLabel } from "@/lib/builds-view";
import type { StructureView } from "@/lib/structures";
import type { WtLang } from "@/lib/walkthrough";

/** three.js loads with the first model opened, never with the page. */
const StructureViewer = dynamic(() => import("./StructureViewer").then((m) => m.StructureViewer), {
  ssr: false,
  loading: () => <p className="hint">Loading the 3D view…</p>,
});

/** A build of the library, as a step lists it (5.8); `model` when it has a 3D model (5.16). */
export type StepBuild = { key: string; title: string; kind: BuildKind; model?: boolean };

type Model = { packId: string; view: StructureView } | "loading" | "missing";
type Sent = "sending" | { to: string[] } | { error: string };

export function GhostButton({
  build,
  players,
  lang,
  packKey = "atmons",
}: {
  build: string;
  /** The account's linked Minecraft players; none means the button explains how to link one. */
  players: string[];
  lang: WtLang;
  packKey?: string;
}) {
  const fr = lang === "fr";
  const qs = packKey !== "atmons" ? `?pack=${encodeURIComponent(packKey)}` : "";
  const [sent, setSent] = useState<Sent | null>(null);
  if (!players.length)
    return (
      <small className="wt-source">
        {fr ? (
          <>
            Pour l&apos;avoir en jeu, <Link href="/settings">reliez votre joueur Minecraft</Link>.
          </>
        ) : (
          <>
            To get it in game, <Link href="/settings">link your Minecraft player</Link>.
          </>
        )}
      </small>
    );
  const send = async () => {
    setSent("sending");
    try {
      const res = await fetch(`/api/atmons/ghost${qs}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ build }),
      });
      const body = (await res.json().catch(() => ({}))) as { players?: string[]; error?: string };
      if (!res.ok) throw new Error(body.error ?? String(res.status));
      setSent({ to: body.players ?? players });
    } catch (e) {
      const why = e instanceof Error ? e.message : "";
      setSent({
        error:
          why === "no player"
            ? fr
              ? "Aucun joueur relié."
              : "No linked player."
            : fr
              ? "Pas envoyé. Vérifiez votre connexion et réessayez."
              : "Not sent. Check your connection and try again.",
      });
    }
  };
  return (
    <span className="wt-ghost">
      <button
        type="button"
        className="btn small"
        disabled={sent === "sending"}
        onClick={() => void send()}
      >
        {sent === "sending"
          ? fr
            ? "Envoi…"
            : "Sending…"
          : fr
            ? "Fantôme en jeu"
            : "Ghost in game"}
      </button>
      <small className="wt-source" role="status">
        {sent && typeof sent === "object" && "to" in sent
          ? fr
            ? `Envoyé à ${sent.to.join(", ")} : il apparaît là où vous regardez en jeu dans quelques secondes (ou à votre prochaine connexion, pendant 24 h).`
            : `Sent to ${sent.to.join(", ")}: it appears where you look in game within seconds (or next time you join, for a day).`
          : sent && typeof sent === "object"
            ? sent.error
            : fr
              ? "Un guide transparent que vous seul voyez en jeu."
              : "A see-through guide only you see in game."}
      </small>
    </span>
  );
}

function BuildRow({
  b,
  players,
  lang,
  packKey = "atmons",
  baseHref = "/atmons",
}: {
  b: StepBuild;
  players: string[];
  lang: WtLang;
  packKey?: string;
  baseHref?: string;
}) {
  const fr = lang === "fr";
  const qs = packKey !== "atmons" ? `?pack=${encodeURIComponent(packKey)}` : "";
  const [model, setModel] = useState<Model | null>(null);
  const open = model !== null;
  const toggle = async () => {
    if (open) return setModel(null);
    setModel("loading");
    try {
      const res = await fetch(`/api/atmons/models/${encodeURIComponent(b.key)}${qs}`);
      if (!res.ok) throw new Error(String(res.status));
      setModel((await res.json()) as { packId: string; view: StructureView });
    } catch {
      setModel("missing");
    }
  };
  return (
    <li className={open ? "open" : undefined}>
      <div className="wt-build-head">
        <span className="tag">{kindLabel(b.kind, lang)}</span>
        <Link href={buildHref(b.key, baseHref)}>{b.title}</Link>
      </div>
      {b.model ? (
        <div className="wt-build-actions">
          <button
            type="button"
            className="btn ghost small"
            aria-expanded={open}
            onClick={() => void toggle()}
          >
            {open ? (fr ? "Fermer la 3D" : "Close 3D") : fr ? "Voir en 3D" : "View in 3D"}
          </button>
          <GhostButton build={b.key} players={players} lang={lang} packKey={packKey} />
        </div>
      ) : (
        <small className="wt-source">{fr ? "Pas encore de modèle 3D." : "No 3D model yet."}</small>
      )}
      {model === "loading" && (
        <p className="hint">{fr ? "Chargement du modèle…" : "Loading the model…"}</p>
      )}
      {model === "missing" && (
        <p className="hint">
          {fr ? "Le modèle n'a pas pu être chargé." : "The model could not be loaded."}
        </p>
      )}
      {model && typeof model === "object" && (
        <div className="wt-build-3d">
          <StructureViewer view={model.view} packId={model.packId} title={b.title} />
          {model.view.materials.length > 0 && (
            <details className="wt-gather">
              <summary>
                {fr ? "À rassembler" : "To gather"} ·{" "}
                {model.view.materials.reduce((n, m) => n + m.count, 0).toLocaleString("en-US")}{" "}
                {fr ? "blocs" : "blocks"}
              </summary>
              <ul>
                {model.view.materials.map((m) => (
                  <li key={m.item}>
                    {m.count.toLocaleString("en-US")} × {m.name}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}
    </li>
  );
}

export function StepBuilds({
  builds,
  players,
  lang,
  packKey = "atmons",
  baseHref = "/atmons",
}: {
  builds: StepBuild[];
  players: string[];
  lang: WtLang;
  packKey?: string;
  baseHref?: string;
}) {
  return (
    <ul className="wt-builds">
      {builds.map((b) => (
        <BuildRow
          key={b.key}
          b={b}
          players={players}
          lang={lang}
          packKey={packKey}
          baseHref={baseHref}
        />
      ))}
    </ul>
  );
}
