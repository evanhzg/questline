"use client";

// The default walkthrough (5.7): chapters and steps you open, search and filter. A step is done when
// all its quests are; checking it off marks the quests it still has open, by the same route a tap on
// /atmons uses, and never marks one not done. Progress follows your quest state, live.
//
// For you (5.10): the same view over your tailored walkthrough. Its "chapters" are runs of one chapter
// in your route's order; each item to bring says how many you hold; the AI's changes are marked, each
// with Undo, and the steps it added are marked done here, since they have no quest.
//
// 5.16: what to do now first (Up next), a bar that stays in reach (search, filters, the next step, any
// chapter), a link per step in the address, and each step's builds in 3D with their ghost in game.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useDeferredValue, useEffect, useRef, useState } from "react";
import type {
  ChangeRef,
  TailoredStep,
  TailoredWalkthrough,
  Walkthrough,
  WalkthroughChapter,
  WalkthroughStep,
} from "@questline/minecraft";
import { openSocket } from "@/lib/socket";
import {
  DEFAULT_FILTERS,
  DETAIL_ICON,
  chapterProgress,
  detailLabel,
  holding,
  missingQuests,
  overallProgress,
  questHref,
  questLabel,
  sourceLabel,
  stepDone,
  upNext,
  visibleChapters,
  type Filters,
  type WtLang,
} from "@/lib/walkthrough";
import { Mark } from "./Mark";
import { GhostButton, StepBuilds, type StepBuild } from "./StepBuilds";

export type { StepBuild } from "./StepBuilds";

/** What For you shows besides its steps (5.10). */
export type TailoredExtras = Pick<TailoredWalkthrough, "skipped" | "counts"> & {
  goal: string;
  player: { name: string; at: string; inventory: boolean } | null;
};

type AnyStep = WalkthroughStep | TailoredStep;

function Meter({ n, of }: { n: number; of: number }) {
  return (
    <span className="meter" aria-hidden="true">
      <b style={{ width: `${of ? Math.min(100, (n / of) * 100) : 0}%` }} />
    </span>
  );
}

const minutes = (m: number) =>
  m >= 60 ? `${Math.floor(m / 60)} h ${m % 60 || ""}`.trim() : `${m} min`;

const stepAnchor = (id: string) => `step-${id}`;
const chapterAnchor = (id: string) => `chapter-${id}`;

function Details({ details, lang }: { details: WalkthroughStep["details"]; lang: WtLang }) {
  if (!details.length) return null;
  return (
    <ul className="wt-details">
      {details.map((d, i) => (
        <li key={i} className={`wt-detail ${d.kind}`}>
          <span className="wt-kind" aria-hidden="true">
            {DETAIL_ICON[d.kind]}
          </span>
          <span>
            <b>{detailLabel(d.kind, lang)}</b> {d.text}
            <small className="wt-source">{sourceLabel(d.source, lang)}</small>
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Undo one of the AI's changes, or mark a step it added done. */
type OnTailor = (ref: ChangeRef, action: "undo" | "finish") => void;

function UndoButton({
  refTo,
  onTailor,
  label,
  lang,
}: {
  refTo: ChangeRef;
  onTailor?: OnTailor;
  label: string;
  lang: WtLang;
}) {
  if (!onTailor) return null;
  return (
    <button
      type="button"
      className="btn ghost small"
      aria-label={label}
      onClick={() => onTailor(refTo, "undo")}
    >
      {lang === "fr" ? "Annuler" : "Undo"}
    </button>
  );
}

/** What to bring, each with how many you hold when your player shares it. */
function BringList({ step, lang }: { step: AnyStep; lang: WtLang }) {
  const t = "tailor" in step ? step.tailor : undefined;
  return (
    <ul className="wt-bring">
      {step.bring.map((b, i) => {
        const have = t?.have[i];
        const words = holding(b.count, have, lang);
        const enough = have !== null && have !== undefined && have >= b.count;
        return (
          <li key={b.item} className={enough ? "done" : undefined}>
            <span className="mono wt-count">{b.count > 1 ? `${b.count}×` : "1×"}</span>
            <span>
              {enough && <span className="sr-only">{lang === "fr" ? "Prêt : " : "Ready: "}</span>}
              {b.name}
              {words && <small className="wt-source">{words}</small>}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

/** The short tags of a step: who changed it, whether it counts, whether you are ready. */
function stepTags(step: AnyStep, lang: WtLang, isNext: boolean) {
  const fr = lang === "fr";
  const t = "tailor" in step ? step.tailor : undefined;
  const tags: { text: string; tone?: "next" | "on" | "warn" }[] = [];
  if (isNext) tags.push({ text: fr ? "À suivre" : "Up next", tone: "next" });
  if (t?.added) tags.push({ text: fr ? "Ajoutée par l'IA" : "Added by the AI" });
  if (t?.moved) tags.push({ text: fr ? "Déplacée par l'IA" : "Moved by the AI" });
  if (step.secret) tags.push({ text: fr ? "Secret" : "Secret" });
  else if (step.optional) tags.push({ text: fr ? "Optionnelle" : "Optional" });
  if (t?.ready) tags.push({ text: fr ? "Prêt" : "Ready", tone: "on" });
  if (t?.blocked) tags.push({ text: fr ? "Bloquée" : "Blocked", tone: "warn" });
  return tags;
}

function StepRow({
  step,
  chapterId,
  done,
  open,
  toggle,
  check,
  builds,
  players,
  onTailor,
  isNext,
  lang,
  packKey,
  baseHref,
}: {
  step: AnyStep;
  chapterId: string;
  done: Set<string>;
  open: boolean;
  toggle: () => void;
  check: (quests: string[]) => void;
  builds?: StepBuild[];
  players: string[];
  onTailor?: OnTailor;
  isNext: boolean;
  lang: WtLang;
  packKey: string;
  baseHref: string;
}) {
  const fr = lang === "fr";
  const t = "tailor" in step ? step.tailor : undefined;
  const added = t?.added;
  const has = stepDone(step, done);
  const left = missingQuests(step, done).length;
  // Secrets stay behind a spoiler placeholder until tapped open or completed (5.14), like /atmons.
  const concealed = !!step.secret && !has && !open;
  const displayTitle = concealed ? (fr ? "Secret caché" : "Hidden secret") : step.title;
  const panel = `wt-step-${step.id}`;
  const tags = concealed
    ? [{ text: fr ? "Secret · appuyer pour révéler" : "Secret · tap to reveal" }]
    : stepTags(step, lang, isNext);
  const hasAside = step.bring.length > 0 || (builds?.length ?? 0) > 0;
  return (
    <li
      className={
        [has ? "done" : "", step.secret ? "wt-secret" : "", isNext ? "wt-next" : ""]
          .filter(Boolean)
          .join(" ") || undefined
      }
      id={stepAnchor(step.id)}
    >
      {added ? (
        <button
          type="button"
          className="tick"
          aria-label={fr ? `${displayTitle} : marquer comme fait` : `${displayTitle}: mark done`}
          title={fr ? "Marquer cette étape comme faite" : "Mark this step done"}
          onClick={() => onTailor?.(added.ref, "finish")}
        >
          <Mark kind="todo" />
        </button>
      ) : (
        <button
          type="button"
          className="tick"
          disabled={has || step.quests.length === 0}
          aria-label={
            has
              ? fr
                ? `${displayTitle} : terminé`
                : `${displayTitle}: done`
              : fr
                ? `${displayTitle} : marquer ${left === 1 ? "la quête" : `${left} quêtes`} comme faite${left > 1 ? "s" : ""}`
                : `${displayTitle}: mark ${left === 1 ? "the quest" : `${left} quests`} done`
          }
          title={
            has
              ? fr
                ? "Terminé"
                : "Done"
              : fr
                ? "Marquer les quêtes de cette étape comme faites"
                : "Mark the quests of this step done"
          }
          onClick={() => check(missingQuests(step, done))}
        >
          <Mark kind={has ? "done" : step.quests.length > left ? "doing" : "todo"} />
        </button>
      )}
      <button
        type="button"
        className="wt-open line-open"
        aria-expanded={open}
        aria-controls={panel}
        onClick={toggle}
      >
        <span className="line-main">
          <b>{displayTitle}</b>
          {tags.length > 0 && (
            <span className="wt-tags">
              {tags.map((g) => (
                <span key={g.text} className={`tag${g.tone ? ` ${g.tone}` : ""}`}>
                  {g.text}
                </span>
              ))}
            </span>
          )}
        </span>
        <span className="line-figures">
          {!added && step.quests.length > 0 && (
            <span className="mono">
              {step.quests.length - left}/{step.quests.length}{" "}
              <small>{fr ? "quêtes" : step.quests.length > 1 ? "quests" : "quest"}</small>
            </span>
          )}
          <small className="mono">
            {[
              !concealed && builds?.length
                ? fr
                  ? `${builds.length} constr.`
                  : `${builds.length} build${builds.length > 1 ? "s" : ""}`
                : "",
              added ? "" : minutes(step.minutes),
            ]
              .filter(Boolean)
              .join(" · ")}
          </small>
        </span>
      </button>
      {open && (
        <div className="wt-body" id={panel}>
          {added && (
            <p className="hint wt-ai">
              {fr ? "Ajoutée pour vous par l'IA :" : "Added for you by the AI:"} {added.reason}{" "}
              <UndoButton
                refTo={added.ref}
                onTailor={onTailor}
                label={fr ? `Annuler : retirer ${step.title}` : `Undo: remove ${step.title}`}
                lang={lang}
              />
            </p>
          )}
          {t?.moved && (
            <p className="hint wt-ai">
              {fr ? "Déplacée ici par l'IA :" : "Moved here by the AI:"} {t.moved.reason}{" "}
              <UndoButton
                refTo={t.moved.ref}
                onTailor={onTailor}
                label={
                  fr ? `Annuler le déplacement de ${step.title}` : `Undo the move of ${step.title}`
                }
                lang={lang}
              />
            </p>
          )}
          <div className={hasAside ? "wt-step-grid" : undefined}>
            <div className="wt-step-main">
              {step.do.length > 0 && (
                <section>
                  <h4>{fr ? "À faire" : "Do"}</h4>
                  <ol className="wt-do">
                    {step.do.map((l, i) => (
                      <li key={i} className={l.quest && done.has(l.quest) ? "done" : undefined}>
                        {l.text}
                        {l.optional && <span className="tag">{fr ? "optionnel" : "optional"}</span>}
                      </li>
                    ))}
                  </ol>
                </section>
              )}
              {step.why.length > 0 && !added && (
                <section>
                  <h4>{fr ? "Pourquoi" : "Why"}</h4>
                  <ul>
                    {step.why.map((w, i) => (
                      <li key={i}>{w}</li>
                    ))}
                  </ul>
                </section>
              )}
              <Details details={step.details} lang={lang} />
              {t && t.notes.length > 0 && (
                <ul className="wt-details">
                  {t.notes.map((n) => (
                    <li key={`${n.ref.proposal}:${n.ref.index}`} className={`wt-detail ${n.kind}`}>
                      <span className="wt-kind" aria-hidden="true">
                        {DETAIL_ICON[n.kind]}
                      </span>
                      <span>
                        <b>{detailLabel(n.kind, lang)}</b> {n.text}
                        <small className="wt-source">
                          {fr ? "Note IA, pour vous" : "AI note, for you"}
                        </small>{" "}
                        <UndoButton
                          refTo={n.ref}
                          onTailor={onTailor}
                          label={fr ? `Annuler la note : ${n.text}` : `Undo the note: ${n.text}`}
                          lang={lang}
                        />
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              {step.quests.length > 0 && (
                <section>
                  <h4>{fr ? "Dans le livre de quêtes" : "In the quest book"}</h4>
                  <ul className="wt-quests">
                    {step.quests.map((q) => (
                      <li key={q} className={done.has(q) ? "done" : undefined}>
                        <Link href={questHref(chapterId, q, baseHref)}>
                          {done.has(q) ? "✓ " : ""}
                          {questLabel(step, q)}
                        </Link>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </div>
            {hasAside && (
              <aside className="wt-step-aside">
                {step.bring.length > 0 && (
                  <section>
                    <h4>{fr ? "À apporter" : "Bring"}</h4>
                    <BringList step={step} lang={lang} />
                  </section>
                )}
                {builds && builds.length > 0 && (
                  <section>
                    <h4>{fr ? "Constructions" : "Builds"}</h4>
                    <StepBuilds
                      builds={builds}
                      players={players}
                      lang={lang}
                      packKey={packKey}
                      baseHref={baseHref}
                    />
                  </section>
                )}
              </aside>
            )}
          </div>
        </div>
      )}
    </li>
  );
}

/** What to do now (5.16): the next step that counts, ready to act on without hunting for it. */
function UpNextPanel({
  next,
  chapterTitle,
  done,
  builds,
  players,
  check,
  onTailor,
  show,
  lang,
  packKey,
}: {
  next: NonNullable<ReturnType<typeof upNext<AnyStep>>>;
  chapterTitle: string;
  done: Set<string>;
  builds?: StepBuild[];
  players: string[];
  check: (quests: string[]) => void;
  onTailor?: OnTailor;
  show: (chapterId: string, stepId: string) => void;
  lang: WtLang;
  packKey: string;
}) {
  const fr = lang === "fr";
  const { step } = next;
  const t = "tailor" in step ? step.tailor : undefined;
  const left = missingQuests(step, done);
  const firstModel = builds?.find((b) => b.model);
  return (
    <section className="wt-upnext" aria-labelledby="wt-upnext-title">
      <p className="wt-upnext-kicker mono">
        {fr ? "À suivre" : "Up next"} · {chapterTitle} ·{" "}
        {fr ? `étape ${next.position} sur ${next.total}` : `step ${next.position} of ${next.total}`}
      </p>
      <h2 id="wt-upnext-title">{step.title}</h2>
      <p className="wt-upnext-meta">
        {[
          t?.added ? "" : minutes(step.minutes),
          left.length
            ? fr
              ? `${left.length} quête${left.length > 1 ? "s" : ""} à faire`
              : `${left.length} quest${left.length > 1 ? "s" : ""} to do`
            : "",
          step.bring.length
            ? fr
              ? `${step.bring.length} objet${step.bring.length > 1 ? "s" : ""} à apporter`
              : `${step.bring.length} thing${step.bring.length > 1 ? "s" : ""} to bring`
            : "",
          t?.ready ? (fr ? "vous avez le nécessaire" : "you have what to bring") : "",
        ]
          .filter(Boolean)
          .join(" · ")}
      </p>
      {step.do.length > 0 && (
        <ol className="wt-do">
          {step.do.slice(0, 3).map((l, i) => (
            <li key={i} className={l.quest && done.has(l.quest) ? "done" : undefined}>
              {l.text}
            </li>
          ))}
          {step.do.length > 3 && (
            <li className="wt-more">
              {fr ? `et ${step.do.length - 3} de plus` : `and ${step.do.length - 3} more`}
            </li>
          )}
        </ol>
      )}
      <div className="wt-upnext-actions">
        <button type="button" className="btn" onClick={() => show(next.chapterId, step.id)}>
          {fr ? "Ouvrir l'étape" : "Open the step"}
        </button>
        {t?.added ? (
          onTailor && (
            <button
              type="button"
              className="btn ghost"
              onClick={() => onTailor(t.added!.ref, "finish")}
            >
              {fr ? "Marquer comme faite" : "Mark it done"}
            </button>
          )
        ) : left.length > 0 ? (
          <button type="button" className="btn ghost" onClick={() => check(left)}>
            {fr
              ? `Marquer ${left.length > 1 ? `les ${left.length} quêtes` : "la quête"} comme faite${left.length > 1 ? "s" : ""}`
              : `Mark ${left.length > 1 ? `the ${left.length} quests` : "the quest"} done`}
          </button>
        ) : null}
        {firstModel && (
          <GhostButton build={firstModel.key} players={players} lang={lang} packKey={packKey} />
        )}
      </div>
      {next.after && (
        <p className="hint">
          {fr ? "Ensuite :" : "After that:"} {next.after.title}
        </p>
      )}
    </section>
  );
}

export function WalkthroughView({
  walkthrough,
  initialDone,
  socketToken,
  builds = {},
  players = [],
  initialStep,
  tailored,
  lang = "en",
  packKey = "atmons",
  baseHref = "/atmons",
}: {
  walkthrough: Walkthrough;
  initialDone: string[];
  socketToken: string;
  /** The library's builds by the step where they pay off (5.8). */
  builds?: Record<string, StepBuild[]>;
  /** The account's linked Minecraft players, for "Ghost in game" (5.16). */
  players?: string[];
  /** A step to open and show first, from ?step= (a build's "pays off at" link). */
  initialStep?: string;
  /** For you (5.10): `walkthrough` then holds the tailored segments; this is the rest of it. */
  tailored?: TailoredExtras;
  /** The account's language setting (5.13). */
  lang?: WtLang;
  /** Pack key for multi-pack API routes (5.17). */
  packKey?: string;
  /** Base route for quest and build links (5.17). */
  baseHref?: string;
}) {
  const fr = lang === "fr";
  const qs = packKey !== "atmons" ? `?pack=${encodeURIComponent(packKey)}` : "";
  const router = useRouter();
  const chapterOf = (stepId: string) =>
    walkthrough.chapters.find((c) => c.steps.some((s) => s.id === stepId))?.id;
  const startChapter = initialStep
    ? chapterOf(initialStep)
    : // For you opens its first run of steps: what to do now.
      tailored
      ? walkthrough.chapters[0]?.id
      : undefined;
  const startSecret =
    !!initialStep &&
    walkthrough.chapters.some((c) => c.steps.some((s) => s.id === initialStep && s.secret));
  const hasSecrets = walkthrough.chapters.some((c) => c.steps.some((s) => s.secret));
  const [done, setDone] = useState(() => new Set(initialDone));
  const [query, setQuery] = useState("");
  const deferred = useDeferredValue(query);
  const [filters, setFilters] = useState<Filters>(() => ({
    ...DEFAULT_FILTERS,
    ...(startSecret ? { showSecrets: true } : {}),
  }));
  const [openChapters, setOpenChapters] = useState<Set<string>>(
    () => new Set(startChapter ? [startChapter] : []),
  );
  const [openSteps, setOpenSteps] = useState<Set<string>>(
    () => new Set(startChapter && initialStep ? [initialStep] : []),
  );
  /** An element to bring into view once it is drawn: a step or a chapter. */
  const [scrollTo, setScrollTo] = useState<string | null>(
    startChapter && initialStep ? stepAnchor(initialStep) : null,
  );

  useEffect(() => {
    if (!scrollTo) return;
    document.getElementById(scrollTo)?.scrollIntoView({ block: "start", behavior: "smooth" });
    setScrollTo(null);
  }, [scrollTo]);

  /** Opens a step (and its chapter), shows it, and puts it in the address so it can be shared. */
  const show = useCallback((chapterId: string, stepId: string) => {
    setQuery("");
    setOpenChapters((s) => new Set(s).add(chapterId));
    setOpenSteps((s) => new Set(s).add(stepId));
    setScrollTo(stepAnchor(stepId));
    window.history.replaceState(null, "", `#${stepAnchor(stepId)}`);
  }, []);

  // A link to a step (#step-<id>) opens it.
  useEffect(() => {
    const id = window.location.hash.startsWith("#step-") ? window.location.hash.slice(6) : "";
    const chapter = id ? chapterOf(id) : undefined;
    if (!id || !chapter) return;
    const secret = walkthrough.chapters.some((c) => c.steps.some((s) => s.id === id && s.secret));
    if (secret) setFilters((f) => ({ ...f, showSecrets: true }));
    show(chapter, id);
    // Once, on arrival.
  }, []);

  const [error, setError] = useState<string | null>(null);
  // Taps are sent one after another, so the server sees them in the order they were made.
  const queue = useRef(Promise.resolve());
  const pending = useRef(0);

  const reload = useCallback(async () => {
    try {
      const res = await fetch(`/api/atmons${qs}`, { cache: "no-store" });
      if (!res.ok) throw new Error(String(res.status));
      const body = (await res.json()) as { done: string[] };
      if (!pending.current) setDone(new Set(body.done));
    } catch {
      setError(
        fr
          ? "Impossible d'actualiser votre progression. Vérifiez votre connexion."
          : "Could not refresh your progress. Check your connection.",
      );
    }
  }, [fr, qs]);

  useEffect(() => {
    const { socket, release } = openSocket(socketToken);
    const onChange = () => void reload();
    socket.on("progress.changed", onChange);
    return () => {
      socket.off("progress.changed", onChange);
      release();
    };
  }, [socketToken, reload]);

  /** Marks quests done, one request each; a quest already done is left as it is. */
  const check = (quests: string[]) => {
    if (!quests.length) return;
    setError(null);
    setDone((d) => new Set([...d, ...quests]));
    for (const quest of quests) {
      pending.current++;
      queue.current = queue.current.then(async () => {
        try {
          const res = await fetch(`/api/atmons${qs}`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ quest, done: true }),
          });
          if (!res.ok) throw new Error(String(res.status));
        } catch {
          setError(
            fr
              ? "Ce changement n'a pas été enregistré. Vérifiez votre connexion et réessayez."
              : "That change was not saved. Check your connection and try again.",
          );
        }
        if (--pending.current === 0) await reload();
      });
    }
  };

  /** Undoes one of the AI's changes, or marks a step it added done, then reads the page again. */
  const onTailor: OnTailor = (ref, action) => {
    setError(null);
    void (async () => {
      try {
        const res = await fetch("/api/atmons/tailor", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ proposal: ref.proposal, index: ref.index, action }),
        });
        if (!res.ok) throw new Error(String(res.status));
        router.refresh();
      } catch {
        setError(
          fr
            ? "Ce changement n'a pas été enregistré. Vérifiez votre connexion et réessayez."
            : "That change was not saved. Check your connection and try again.",
        );
      }
    })();
  };

  const flip = (set: Set<string>, id: string) => {
    const next = new Set(set);
    if (!next.delete(id)) next.add(id);
    return next;
  };
  const toggleStep = (id: string) =>
    setOpenSteps((s) => {
      const next = flip(s, id);
      // The address names the step you opened last, so it can be shared or bookmarked.
      if (next.has(id)) window.history.replaceState(null, "", `#${stepAnchor(id)}`);
      return next;
    });

  const searching = deferred.trim().length > 0;
  const shown = visibleChapters(walkthrough.chapters, deferred, done, filters);
  const total = overallProgress(walkthrough.chapters, done);
  const titles = new Map(walkthrough.chapters.map((c) => [c.id, c.title]));
  const setFilter = (patch: Partial<Filters>) => setFilters((f) => ({ ...f, ...patch }));
  const next = upNext<AnyStep>(walkthrough.chapters, done);
  const onTailorHere = tailored ? onTailor : undefined;

  const chip = (on: boolean, label: string, flipIt: () => void) => (
    <button type="button" aria-pressed={on} onClick={flipIt}>
      {label}
    </button>
  );

  const bar = (
    <div className="wt-bar" role="search">
      <input
        type="search"
        aria-label={fr ? "Rechercher dans le guide" : "Search the walkthrough"}
        placeholder={
          fr
            ? "Rechercher chapitres, étapes, objets, notes"
            : "Search chapters, steps, items, notes"
        }
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      <div className="wt-chips" aria-label={fr ? "Filtres" : "Filters"}>
        {chip(filters.hideDone, fr ? "Masquer les terminées" : "Hide done", () =>
          setFilter({ hideDone: !filters.hideDone }),
        )}
        {chip(filters.showOptional, fr ? "Optionnelles" : "Optional", () =>
          setFilter({ showOptional: !filters.showOptional }),
        )}
        {hasSecrets &&
          chip(filters.showSecrets, fr ? "Secrets" : "Secrets", () =>
            setFilter({ showSecrets: !filters.showSecrets }),
          )}
      </div>
      <div className="wt-jump">
        <select
          aria-label={fr ? "Aller au chapitre" : "Go to chapter"}
          value=""
          onChange={(e) => {
            const id = e.target.value;
            if (!id) return;
            setQuery("");
            setOpenChapters((s) => new Set(s).add(id));
            setScrollTo(chapterAnchor(id));
          }}
        >
          <option value="">{fr ? "Aller au chapitre…" : "Go to chapter…"}</option>
          {walkthrough.chapters.map((c) => {
            const p = chapterProgress(c, done);
            return (
              <option key={c.id} value={c.id}>
                {c.title} · {p.done}/{p.total}
              </option>
            );
          })}
        </select>
        {next && (
          <button
            type="button"
            className="btn ghost small"
            onClick={() => show(next.chapterId, next.step.id)}
          >
            {fr ? "Étape suivante" : "Next step"}
          </button>
        )}
      </div>
    </div>
  );

  const upNextPanel = next ? (
    <UpNextPanel
      next={next}
      chapterTitle={titles.get(next.chapterId) ?? ""}
      done={done}
      builds={builds[next.step.id]}
      players={players}
      check={check}
      onTailor={onTailorHere}
      show={show}
      lang={lang}
      packKey={packKey}
    />
  ) : (
    <section className="wt-upnext done">
      <p className="wt-upnext-kicker mono">{fr ? "Terminé" : "All done"}</p>
      <h2>
        {fr ? "Toutes les étapes qui comptent sont faites." : "Every step that counts is done."}
      </h2>
      <p className="hint">
        {fr
          ? "Les étapes optionnelles et les secrets restent à explorer."
          : "Optional steps and secrets are left to explore."}
      </p>
    </section>
  );

  const list = (
    <>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <p className="hint" aria-live="polite">
        {searching
          ? fr
            ? `${shown.reduce((n, v) => n + v.steps.length, 0)} étapes dans ${shown.length} chapitres correspondent.`
            : `${shown.reduce((n, v) => n + v.steps.length, 0)} steps in ${shown.length} chapters match.`
          : tailored
            ? fr
              ? `${tailored.counts.steps} étapes, dans l'ordre de votre route.`
              : `${tailored.counts.steps} steps, in the order of your route.`
            : fr
              ? `${walkthrough.counts.steps} étapes dans ${walkthrough.chapters.length} chapitres, dans l'ordre de jeu.`
              : `${walkthrough.counts.steps} steps in ${walkthrough.chapters.length} chapters, in the order to play them.`}
      </p>
      {shown.length === 0 && (
        <p className="summary">
          {fr ? "Aucun résultat. " : "Nothing matches. "}
          <button
            type="button"
            className="btn ghost small"
            onClick={() => {
              setQuery("");
              setFilters(DEFAULT_FILTERS);
            }}
          >
            {fr ? "Effacer la recherche et les filtres" : "Clear the search and filters"}
          </button>
        </p>
      )}
      <ul className="lines wt-chapters">
        {shown.map(({ chapter, steps }) => (
          <ChapterRow
            key={chapter.id}
            chapter={chapter}
            steps={steps}
            done={done}
            showSecrets={filters.showSecrets}
            // A search opens the chapters it found things in.
            open={searching || openChapters.has(chapter.id)}
            toggle={() => setOpenChapters((s) => flip(s, chapter.id))}
            openSteps={openSteps}
            toggleStep={toggleStep}
            check={check}
            titles={titles}
            builds={builds}
            players={players}
            onTailor={onTailorHere}
            nextStep={next?.step.id}
            lang={lang}
            packKey={packKey}
            baseHref={baseHref}
          />
        ))}
      </ul>
    </>
  );

  if (tailored) {
    // Steps still to do, live: checking one off here takes it off the count.
    const all = walkthrough.chapters.flatMap((c) => c.steps);
    const togo = all.filter((s) => !s.optional && !stepDone(s, done));
    const left = togo.reduce((n, s) => n + s.minutes, 0);
    const counted = all.filter((s) => !s.optional).length;
    return (
      <>
        <dl className="stats">
          <div className="stat">
            <dt>{fr ? "Étapes restantes" : "Steps to go"}</dt>
            <dd>{togo.length}</dd>
            <Meter n={counted - togo.length} of={counted} />
          </div>
          <div className="stat">
            <dt>{fr ? "Environ" : "About"}</dt>
            <dd>{minutes(left)}</dd>
          </div>
          <div className="stat">
            <dt>{fr ? "Ajustements IA" : "AI changes"}</dt>
            <dd>{tailored.counts.ai}</dd>
          </div>
          <div className="stat">
            <dt>Pack</dt>
            <dd className="mono">{walkthrough.packVersion ?? "?"}</dd>
          </div>
        </dl>
        <p className="hint">
          {fr ? (
            <>
              Votre route vers {tailored.goal}, dans l&apos;ordre de jeu : {tailored.counts.done}{" "}
              étapes terminées
              {tailored.counts.outside > 0
                ? `, ${tailored.counts.outside} hors objectif ou mises de côté (dans Par défaut)`
                : ""}
              .{" "}
              {tailored.player
                ? tailored.player.inventory
                  ? `Ce qu'il faut apporter est vérifié par rapport à ce que possède ${tailored.player.name} (inventaire et coffre de l'Ender, dernier envoi de Questline Link).`
                  : `${tailored.player.name} ne partage pas son inventaire, les objets à apporter ne sont donc pas vérifiés.`
                : "Reliez votre joueur Minecraft (Settings) pour vérifier les objets à apporter avec votre inventaire."}
            </>
          ) : (
            <>
              Your route to {tailored.goal}, in the order to play it: {tailored.counts.done} steps
              done
              {tailored.counts.outside > 0
                ? `, ${tailored.counts.outside} outside your goal or set aside (in Default)`
                : ""}
              .{" "}
              {tailored.player
                ? tailored.player.inventory
                  ? `What to bring is checked against what ${tailored.player.name} holds (inventory and ender chest, as Questline Link last reported).`
                  : `${tailored.player.name} does not share their inventory, so what to bring is not checked.`
                : "Link your Minecraft player (Settings) to check what to bring against your inventory."}
            </>
          )}
        </p>
        {upNextPanel}
        {bar}
        {list}
        {tailored.skipped.length > 0 && (
          <section className="wt-skipped" aria-label={fr ? "Passées pour vous" : "Skipped for you"}>
            <h3>
              {fr ? "Passées pour vous" : "Skipped for you"} ({tailored.skipped.length})
            </h3>
            <p className="hint">
              {fr
                ? "L'IA les a retirées de votre route ici uniquement : leurs quêtes restent dans votre route, dans /ql next et dans le livre de quêtes."
                : "The AI took these out of your route here only: their quests stay on your route, in /ql next and in the quest book."}
            </p>
            <ul className="lines">
              {tailored.skipped.map(({ step, ref, reason }) => (
                <li key={step.id}>
                  <span className="line-main">
                    <b>{step.title}</b>
                    <small>{reason}</small>
                  </span>
                  <button
                    type="button"
                    className="btn ghost small"
                    aria-label={
                      fr ? `Afficher ${step.title} à nouveau` : `Show ${step.title} again`
                    }
                    onClick={() => onTailor(ref, "undo")}
                  >
                    {fr ? "Afficher à nouveau" : "Show again"}
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
      </>
    );
  }

  return (
    <>
      <dl className="stats">
        <div className="stat">
          <dt>{fr ? "Étapes terminées" : "Steps done"}</dt>
          <dd>
            {total.done} / {total.total}
          </dd>
          <Meter n={total.done} of={total.total} />
        </div>
        <div className="stat">
          <dt>{fr ? "Chapitres terminés" : "Chapters done"}</dt>
          <dd>
            {total.chaptersDone} / {walkthrough.chapters.length}
          </dd>
        </div>
        <div className="stat">
          <dt>Pack</dt>
          <dd className="mono">{walkthrough.packVersion ?? "?"}</dd>
        </div>
      </dl>
      {upNextPanel}
      {bar}
      {list}
    </>
  );
}

function ChapterRow({
  chapter,
  steps,
  done,
  showSecrets,
  open,
  toggle,
  openSteps,
  toggleStep,
  check,
  titles,
  builds,
  players,
  onTailor,
  nextStep,
  lang,
  packKey,
  baseHref,
}: {
  onTailor?: OnTailor;
  builds: Record<string, StepBuild[]>;
  players: string[];
  titles: Map<string, string>;
  chapter: WalkthroughChapter;
  steps: WalkthroughStep[];
  done: Set<string>;
  showSecrets: boolean;
  open: boolean;
  toggle: () => void;
  openSteps: Set<string>;
  toggleStep: (id: string) => void;
  check: (quests: string[]) => void;
  nextStep?: string;
  lang: WtLang;
  packKey: string;
  baseHref: string;
}) {
  const fr = lang === "fr";
  const p = chapterProgress(chapter, done);
  const hiddenSecrets = showSecrets
    ? 0
    : chapter.steps.filter((s) => s.secret && !stepDone(s, done)).length;
  const shownOptional = Math.max(0, p.optional - hiddenSecrets);
  const shownSecrets = chapter.steps.filter(
    (s) => s.secret && (showSecrets || stepDone(s, done)),
  ).length;
  const complete = p.total > 0 && p.done === p.total;
  const hasNext = !!nextStep && chapter.steps.some((s) => s.id === nextStep);
  const panel = `wt-chapter-${chapter.id}`;
  return (
    <li
      className={
        [complete ? "done" : "", hasNext ? "wt-next" : ""].filter(Boolean).join(" ") || undefined
      }
      id={chapterAnchor(chapter.id)}
    >
      <span className="tick" aria-hidden="true">
        <Mark kind={complete ? "done" : p.done + p.optionalDone > 0 ? "doing" : "todo"} />
      </span>
      <button
        type="button"
        className="wt-open line-open"
        aria-expanded={open}
        aria-controls={panel}
        onClick={toggle}
      >
        <span className="line-main">
          <b>{chapter.title}</b>
          <small>
            {[
              chapter.subtitle,
              shownOptional
                ? fr
                  ? `${shownOptional} optionnelle${shownOptional > 1 ? "s" : ""}${shownSecrets ? ` dont ${shownSecrets} secrète${shownSecrets > 1 ? "s" : ""}` : ""}`
                  : `${shownOptional} optional${shownSecrets ? ` (${shownSecrets} secret)` : ""}`
                : "",
              minutes(chapter.minutes),
            ]
              .filter(Boolean)
              .join(" · ")}
          </small>
          {hasNext && <span className="tag next">{fr ? "Vous êtes ici" : "You are here"}</span>}
        </span>
        <span className="line-figures">
          <span className="mono">
            {p.done} / {p.total}
          </span>
          <Meter n={p.done} of={p.total} />
        </span>
      </button>
      {open && (
        <div className="wt-chapter" id={panel}>
          {chapter.intro && <p className="summary">{chapter.intro}</p>}
          {chapter.needs.length > 0 && (
            <p className="hint">
              {fr ? "Quêtes requises dans :" : "Needs quests from:"}{" "}
              {chapter.needs.map((n) => titles.get(n) ?? n).join(", ")}
            </p>
          )}
          <Details details={chapter.details} lang={lang} />
          {steps.length === 0 ? (
            <p className="hint">
              {fr
                ? "Aucune étape à afficher avec ces filtres."
                : "No steps to show with these filters."}
            </p>
          ) : (
            <ul className="lines wt-steps">
              {steps.map((s) => (
                <StepRow
                  key={s.id}
                  step={s}
                  // A run of For you knows its chapter in the book.
                  chapterId={"chapterId" in chapter ? String(chapter.chapterId) : chapter.id}
                  done={done}
                  open={openSteps.has(s.id)}
                  toggle={() => toggleStep(s.id)}
                  check={check}
                  builds={builds[s.id]}
                  players={players}
                  onTailor={onTailor}
                  isNext={s.id === nextStep}
                  lang={lang}
                  packKey={packKey}
                  baseHref={baseHref}
                />
              ))}
            </ul>
          )}
        </div>
      )}
    </li>
  );
}
