"use client";

// The walkthrough (5.7, For you 5.10, 5.16), reworked in 5.17.1 for a calm read:
// - Now: the step to play, its few lines to do, what to bring as have/need bars, its build in 3D, and
//   one main button. The rest of the step waits behind "See it all".
// - Your route: the chapters as a strip of tiles (done, here, still to come); one chapter at a time
//   below it, its finished steps folded into one line.
// - A step's row is its title, a few markers (3D, KEY, AI, ...) and its time; opened, what to do on
//   the left and what to bring and build on the right. Search looks through every chapter at once.
// Checking a step off marks the quests it still has open, by the same route a tap on the quest book
// uses, and never marks one not done. Progress follows your quest state, live, over the socket.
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
import { modelHref } from "@/lib/builds-view";
import {
  DEFAULT_FILTERS,
  DETAIL_ICON,
  chapterProgress,
  detailLabel,
  missingQuests,
  questHref,
  stepDone,
  stepMarks,
  upNext,
  visibleChapters,
  type Filters,
  type StepMark,
  type UpNext,
  type WtLang,
} from "@/lib/walkthrough";
import { BuildThumb } from "./BuildThumb";
import { Mark } from "./Mark";
import { GhostButton, StepBuilds, type StepBuild } from "./StepBuilds";

export type { StepBuild } from "./StepBuilds";

/** What For you shows besides its steps (5.10). */
export type TailoredExtras = Pick<TailoredWalkthrough, "skipped" | "counts"> & {
  goal: string;
  player: { name: string; at: string; inventory: boolean } | null;
};

type AnyStep = WalkthroughStep | TailoredStep;
/** Undo one of the AI's changes, or mark a step it added done. */
type OnTailor = (ref: ChangeRef, action: "undo" | "finish") => void;

const minutes = (m: number) =>
  m >= 60 ? `${Math.floor(m / 60)} h ${m % 60 || ""}`.trim() : `${m} min`;
const stepAnchor = (id: string) => `step-${id}`;
const tailorOf = (s: AnyStep) => ("tailor" in s ? s.tailor : undefined);
const plural = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`;

const MARK: Record<StepMark, { en: string; fr: string; title: { en: string; fr: string } }> = {
  "3d": {
    en: "3D",
    fr: "3D",
    title: { en: "A build to see in 3D and place", fr: "Une construction à voir en 3D et placer" },
  },
  key: {
    en: "Key",
    fr: "Clé",
    title: { en: "Unlocks a lot after it", fr: "Débloque beaucoup de choses" },
  },
  warn: { en: "!", fr: "!", title: { en: "Has a warning", fr: "Contient un avertissement" } },
  ai: {
    en: "AI",
    fr: "IA",
    title: { en: "Added or moved for you", fr: "Ajoutée ou déplacée pour vous" },
  },
  optional: { en: "Optional", fr: "Option", title: { en: "Optional", fr: "Optionnelle" } },
  secret: { en: "Secret", fr: "Secret", title: { en: "A secret", fr: "Un secret" } },
};

function Marks({ marks, lang }: { marks: StepMark[]; lang: WtLang }) {
  if (!marks.length) return null;
  return (
    <span className="wt-marks">
      {marks.map((m) => (
        <span key={m} className={`wt-mark m-${m}`} title={MARK[m].title[lang]}>
          {MARK[m][lang]}
        </span>
      ))}
    </span>
  );
}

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

/** What to bring: name, a have/need bar when your player shares it, and the count. */
function Bring({ step, lang }: { step: AnyStep; lang: WtLang }) {
  const t = tailorOf(step);
  const fr = lang === "fr";
  return (
    <ul className="wt-bring">
      {step.bring.map((b, i) => {
        const have = t?.have[i];
        const known = have !== null && have !== undefined;
        const enough = known && have >= b.count;
        return (
          <li key={b.item} className={enough ? "enough" : known ? "short" : undefined}>
            <span className="wt-bring-name">{b.name}</span>
            {known ? (
              <span className="wt-bar" aria-hidden="true">
                <b style={{ width: `${Math.min(100, (have / Math.max(1, b.count)) * 100)}%` }} />
              </span>
            ) : (
              <span />
            )}
            <span className="mono wt-bring-count">
              {known ? (
                <>
                  <span className="sr-only">
                    {fr ? `vous en avez ${have} sur ${b.count}` : `you have ${have} of ${b.count}`}
                  </span>
                  <span aria-hidden="true">
                    {have}/{b.count}
                  </span>
                </>
              ) : (
                `×${b.count}`
              )}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

function Details({ step, onTailor, lang }: { step: AnyStep; onTailor?: OnTailor; lang: WtLang }) {
  const fr = lang === "fr";
  const notes = tailorOf(step)?.notes ?? [];
  if (!step.details.length && !notes.length) return null;
  return (
    <ul className="wt-details">
      {step.details.map((d, i) => (
        <li key={i} className={`wt-detail ${d.kind}`}>
          <span className="wt-kind" aria-hidden="true">
            {DETAIL_ICON[d.kind]}
          </span>
          <span>
            <span className="sr-only">{detailLabel(d.kind, lang)}: </span>
            {d.text}
          </span>
        </li>
      ))}
      {notes.map((n) => (
        <li key={`${n.ref.proposal}:${n.ref.index}`} className={`wt-detail ${n.kind}`}>
          <span className="wt-kind" aria-hidden="true">
            {DETAIL_ICON[n.kind]}
          </span>
          <span>
            {n.text} <span className="wt-mark m-ai">{fr ? "IA" : "AI"}</span>{" "}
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
  );
}

type Shared = {
  done: Set<string>;
  players: string[];
  onTailor?: OnTailor;
  lang: WtLang;
  packKey: string;
  baseHref: string;
};

/** An opened step: what to do on the left; what to bring and build on the right. */
function StepBody({
  step,
  chapterId,
  builds,
  done,
  players,
  onTailor,
  lang,
  packKey,
  baseHref,
}: Shared & { step: AnyStep; chapterId: string; builds?: StepBuild[] }) {
  const fr = lang === "fr";
  const t = tailorOf(step);
  const added = t?.added;
  const aside = step.bring.length > 0 || (builds?.length ?? 0) > 0;
  const firstOpen = step.quests.find((q) => !done.has(q)) ?? step.quests[0];
  return (
    <div className="wt-body" id={`wt-step-${step.id}`}>
      {added && (
        <p className="wt-ai">
          <span className="wt-mark m-ai">{fr ? "IA" : "AI"}</span> {added.reason}{" "}
          <UndoButton
            refTo={added.ref}
            onTailor={onTailor}
            label={fr ? `Annuler : retirer ${step.title}` : `Undo: remove ${step.title}`}
            lang={lang}
          />
        </p>
      )}
      {t?.moved && (
        <p className="wt-ai">
          <span className="wt-mark m-ai">{fr ? "IA" : "AI"}</span> {t.moved.reason}{" "}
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
      <div className={aside ? "wt-step-grid" : undefined}>
        <div className="wt-step-main">
          {step.do.length > 0 && (
            <ol className="wt-do">
              {step.do.map((l, i) => (
                <li key={i} className={l.quest && done.has(l.quest) ? "done" : undefined}>
                  <span className="wt-check" aria-hidden="true" />
                  <span>
                    {l.text}
                    {l.optional && (
                      <span className="wt-mark m-optional">{fr ? "option" : "optional"}</span>
                    )}
                  </span>
                </li>
              ))}
            </ol>
          )}
          <Details step={step} onTailor={onTailor} lang={lang} />
          <div className="wt-more-row">
            {step.why.length > 0 && !added && (
              <details className="wt-why">
                <summary>{fr ? "Pourquoi cette étape ?" : "Why this step?"}</summary>
                <ul>
                  {step.why.map((w, i) => (
                    <li key={i}>{w}</li>
                  ))}
                </ul>
              </details>
            )}
            {firstOpen && (
              <Link className="wt-book-link" href={questHref(chapterId, firstOpen, baseHref)}>
                {fr ? "Voir dans le livre" : "Open in the quest book"}
              </Link>
            )}
          </div>
        </div>
        {aside && (
          <aside className="wt-step-aside">
            {step.bring.length > 0 && (
              <section>
                <h4>{fr ? "À apporter" : "Bring"}</h4>
                <Bring step={step} lang={lang} />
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
  );
}

function StepRow(
  props: Shared & {
    step: AnyStep;
    chapterId: string;
    builds?: StepBuild[];
    open: boolean;
    toggle: () => void;
    check: (quests: string[]) => void;
    isNext: boolean;
  },
) {
  const { step, done, open, toggle, check, builds, onTailor, isNext, lang } = props;
  const fr = lang === "fr";
  const added = tailorOf(step)?.added;
  const has = stepDone(step, done);
  const left = missingQuests(step, done).length;
  // Secrets stay behind a placeholder until tapped open or completed (5.14), like the quest book.
  const concealed = !!step.secret && !has && !open;
  const title = concealed ? (fr ? "Secret caché" : "Hidden secret") : step.title;
  const marks: StepMark[] = concealed
    ? ["secret"]
    : stepMarks(step, builds?.some((b) => b.model) ?? false);
  const cls = [has ? "done" : "", isNext ? "next" : "", open ? "open" : ""].filter(Boolean);
  return (
    <li id={stepAnchor(step.id)} className={cls.join(" ") || undefined}>
      {added ? (
        <button
          type="button"
          className="tick"
          aria-label={fr ? `${title} : marquer comme fait` : `${title}: mark done`}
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
                ? `${title} : terminé`
                : `${title}: done`
              : fr
                ? `${title} : marquer comme fait`
                : `${title}: mark done`
          }
          onClick={() => check(missingQuests(step, done))}
        >
          <Mark kind={has ? "done" : step.quests.length > left ? "doing" : "todo"} />
        </button>
      )}
      <button
        type="button"
        className="wt-row"
        aria-expanded={open}
        aria-controls={open ? `wt-step-${step.id}` : undefined}
        onClick={toggle}
      >
        <b>
          {concealed ? <span className="wt-concealed">{title}</span> : title}
          {concealed && <small> · {fr ? "touchez pour révéler" : "tap to reveal"}</small>}
        </b>
        <Marks marks={concealed ? [] : marks} lang={lang} />
        <span className="mono wt-time">{added || concealed ? "" : minutes(step.minutes)}</span>
      </button>
      {open && <StepBody {...props} />}
    </li>
  );
}

/** What to do now (5.16, 5.17.1): the next step that counts, ready to act on. */
function NowPanel({
  next,
  chapterTitle,
  builds,
  check,
  show,
  done,
  players,
  onTailor,
  lang,
  packKey,
  baseHref,
}: Shared & {
  next: UpNext<AnyStep>;
  chapterTitle: string;
  builds?: StepBuild[];
  check: (quests: string[]) => void;
  show: (chapterId: string, stepId: string) => void;
}) {
  const fr = lang === "fr";
  const { step } = next;
  const t = tailorOf(step);
  const left = missingQuests(step, done);
  const build = builds?.find((b) => b.model) ?? builds?.[0];
  const lines = step.do.slice(0, 4);
  const meta = [
    t?.added ? "" : fr ? `environ ${minutes(step.minutes)}` : `about ${minutes(step.minutes)}`,
    left.length
      ? fr
        ? plural(left.length, "quête à faire", "quêtes à faire")
        : plural(left.length, "quest left", "quests left")
      : "",
  ].filter(Boolean);
  return (
    <section className="wt-now" aria-labelledby="wt-now-title">
      <div className="wt-now-main">
        <p className="wt-kicker">
          <span className="wt-now-dot" aria-hidden="true" />
          {fr ? "Maintenant" : "Now"} · {chapterTitle} ·{" "}
          {fr
            ? `étape ${next.position} sur ${next.total}`
            : `step ${next.position} of ${next.total}`}
        </p>
        <h2 id="wt-now-title">{step.title}</h2>
        <p className="wt-now-meta">
          {meta.join(" · ")}
          {t?.ready && (
            <span className="wt-ready">
              {meta.length ? " · " : ""}
              {fr ? "vous avez de quoi apporter" : "you have what to bring"}
            </span>
          )}
        </p>
        {lines.length > 0 && (
          <ol className="wt-do">
            {lines.map((l, i) => (
              <li key={i} className={l.quest && done.has(l.quest) ? "done" : undefined}>
                <span className="wt-check" aria-hidden="true" />
                <span>{l.text}</span>
              </li>
            ))}
            {step.do.length > lines.length && (
              <li className="wt-more">
                {fr
                  ? `et ${step.do.length - lines.length} de plus`
                  : `and ${step.do.length - lines.length} more`}
              </li>
            )}
          </ol>
        )}
        <div className="wt-now-actions">
          {t?.added ? (
            onTailor && (
              <button
                type="button"
                className="btn"
                onClick={() => onTailor(t.added!.ref, "finish")}
              >
                {fr ? "Marquer l'étape faite" : "Mark the step done"}
              </button>
            )
          ) : left.length > 0 ? (
            <button type="button" className="btn" onClick={() => check(left)}>
              {fr ? "Marquer l'étape faite" : "Mark the step done"}
            </button>
          ) : null}
          <button type="button" className="btn ghost" onClick={() => show(next.chapterId, step.id)}>
            {fr ? "Tout voir" : "See it all"}
          </button>
        </div>
        {next.after && (
          <p className="wt-after">
            {fr ? "Ensuite : " : "After that: "}
            {next.after.title}
          </p>
        )}
      </div>
      {(build || step.bring.length > 0) && (
        <div className="wt-now-side">
          {build && (
            <div className="wt-now-build">
              <Link href={modelHref(build.key, baseHref)}>
                <BuildThumb build={build.key} model={!!build.model} packKey={packKey} />
                <span>
                  {build.model && <span className="wt-mark m-3d">3D</span>}
                  <b>{build.title}</b>
                </span>
              </Link>
              {build.model && (
                <GhostButton build={build.key} players={players} lang={lang} packKey={packKey} />
              )}
            </div>
          )}
          {step.bring.length > 0 && (
            <div>
              <h4>{fr ? "À apporter" : "Bring"}</h4>
              <Bring step={step} lang={lang} />
            </div>
          )}
        </div>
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
  /** The Minecraft pack (5.17). */
  packKey?: string;
  /** The pack's pages (5.17). */
  baseHref?: string;
}) {
  const fr = lang === "fr";
  const router = useRouter();
  const chapters = walkthrough.chapters;
  const qs = packKey !== "atmons" ? `?pack=${encodeURIComponent(packKey)}` : "";
  const chapterOf = (stepId: string) =>
    chapters.find((c) => c.steps.some((s) => s.id === stepId))?.id;
  const isSecret = (stepId: string) =>
    chapters.some((c) => c.steps.some((s) => s.id === stepId && s.secret));
  const startChapter = initialStep ? chapterOf(initialStep) : undefined;

  const [done, setDone] = useState(() => new Set(initialDone));
  const [query, setQuery] = useState("");
  const deferred = useDeferredValue(query);
  const [filters, setFilters] = useState<Filters>(() => ({
    ...DEFAULT_FILTERS,
    ...(initialStep && isSecret(initialStep) ? { showSecrets: true } : {}),
  }));
  const next = upNext<AnyStep>(chapters, done);
  const [chapterId, setChapterId] = useState<string | undefined>(
    () => startChapter ?? next?.chapterId ?? chapters[0]?.id,
  );
  const [openSteps, setOpenSteps] = useState<Set<string>>(
    () => new Set(startChapter && initialStep ? [initialStep] : []),
  );
  /** The chapters whose finished steps are unfolded. */
  const [showDone, setShowDone] = useState<Set<string>>(() => new Set());
  const [scrollTo, setScrollTo] = useState<string | null>(
    startChapter && initialStep ? stepAnchor(initialStep) : null,
  );
  const strip = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!scrollTo) return;
    document.getElementById(scrollTo)?.scrollIntoView({ block: "start", behavior: "smooth" });
    setScrollTo(null);
  }, [scrollTo]);

  // The chapter you are reading stays in view in the strip.
  useEffect(() => {
    const el = strip.current?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (el && strip.current)
      strip.current.scrollLeft = el.offsetLeft - strip.current.clientWidth / 2 + el.clientWidth / 2;
  }, [chapterId]);

  /** Opens a step in its chapter, brings it into view and names it in the address. */
  const show = useCallback((chapter: string, stepId: string) => {
    setQuery("");
    setChapterId(chapter);
    setOpenSteps((s) => new Set(s).add(stepId));
    setScrollTo(stepAnchor(stepId));
    window.history.replaceState(null, "", `#${stepAnchor(stepId)}`);
  }, []);

  // A link to a step (#step-<id>) opens it.
  useEffect(() => {
    const id = window.location.hash.startsWith("#step-") ? window.location.hash.slice(6) : "";
    const chapter = id ? chapterOf(id) : undefined;
    if (!id || !chapter) return;
    if (isSecret(id)) setFilters((f) => ({ ...f, showSecrets: true }));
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

  const saveFailed = fr
    ? "Ce changement n'a pas été enregistré. Vérifiez votre connexion et réessayez."
    : "That change was not saved. Check your connection and try again.";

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
          setError(saveFailed);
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
        setError(saveFailed);
      }
    })();
  };
  const onTailorHere = tailored ? onTailor : undefined;

  const toggleStep = (id: string) => {
    const opening = !openSteps.has(id);
    setOpenSteps((s) => {
      const n = new Set(s);
      if (opening) n.add(id);
      else n.delete(id);
      return n;
    });
    // Outside the updater: the router follows the address and must not update while React renders.
    if (opening) window.history.replaceState(null, "", `#${stepAnchor(id)}`);
  };

  const searching = deferred.trim().length > 0;
  const titles = new Map(chapters.map((c) => [c.id, c.title]));
  const setFilter = (patch: Partial<Filters>) => setFilters((f) => ({ ...f, ...patch }));
  const hasSecrets = chapters.some((c) => c.steps.some((s) => s.secret));
  const hasOptional = chapters.some((c) => c.steps.some((s) => s.optional));
  const found = searching ? visibleChapters(chapters, deferred, done, filters) : [];
  const current = chapters.find((c) => c.id === chapterId) ?? chapters[0];
  // A run of For you knows its chapter in the quest book.
  const bookChapter = (c: WalkthroughChapter) =>
    "chapterId" in c ? String((c as { chapterId: unknown }).chapterId) : c.id;
  const shared: Shared = {
    done,
    players,
    onTailor: onTailorHere,
    lang,
    packKey,
    baseHref,
  };

  const row = (s: AnyStep, c: WalkthroughChapter) => (
    <StepRow
      key={s.id}
      {...shared}
      step={s}
      chapterId={bookChapter(c)}
      builds={builds[s.id]}
      open={openSteps.has(s.id)}
      toggle={() => toggleStep(s.id)}
      check={check}
      isNext={s.id === next?.step.id}
    />
  );

  const chapterPanel = (c: WalkthroughChapter) => {
    const shown = visibleChapters([c], "", done, filters)[0]?.steps ?? [];
    const finished = shown.filter((s) => stepDone(s, done));
    const toDo = shown.filter((s) => !stepDone(s, done));
    const unfolded = showDone.has(c.id);
    const p = chapterProgress(c, done);
    return (
      <section className="wt-chapter" aria-labelledby="wt-chapter-title">
        <div className="wt-chapter-head">
          <h3 id="wt-chapter-title">{c.title}</h3>
          <span className="mono">
            {p.done}/{p.total}
          </span>
          {(c.subtitle || c.intro) && <p>{c.subtitle || c.intro}</p>}
        </div>
        <ol className="wt-steps">
          {finished.length > 0 && (
            <li className="wt-folded">
              <span className="tick" aria-hidden="true">
                <Mark kind="done" />
              </span>
              <button
                type="button"
                className="wt-row"
                aria-expanded={unfolded}
                onClick={() =>
                  setShowDone((s) => {
                    const n = new Set(s);
                    if (!n.delete(c.id)) n.add(c.id);
                    return n;
                  })
                }
              >
                <span>
                  {fr
                    ? plural(finished.length, "étape terminée", "étapes terminées")
                    : plural(finished.length, "step done", "steps done")}
                </span>
                <span className="wt-time">
                  {unfolded ? (fr ? "Masquer" : "Hide") : fr ? "Afficher" : "Show"}
                </span>
              </button>
            </li>
          )}
          {finished.filter((s) => unfolded || openSteps.has(s.id)).map((s) => row(s, c))}
          {toDo.map((s) => row(s, c))}
        </ol>
        {shown.length === 0 && (
          <p className="hint">
            {fr ? "Rien à afficher avec ces filtres." : "Nothing to show with these filters."}
          </p>
        )}
      </section>
    );
  };

  // For you: the route in a line.
  const togo = chapters.flatMap((c) => c.steps).filter((s) => !s.optional && !stepDone(s, done));

  return (
    <div className="wt">
      {tailored && (
        <p className="wt-route-line">
          {fr ? "Votre route vers " : "Your route to "}
          <b>{tailored.goal}</b> ·{" "}
          {fr
            ? `${togo.length} étapes, environ ${minutes(togo.reduce((n, s) => n + s.minutes, 0))}`
            : `${togo.length} steps, about ${minutes(togo.reduce((n, s) => n + s.minutes, 0))}`}
          {tailored.player
            ? tailored.player.inventory
              ? fr
                ? ` · objets vérifiés avec l'inventaire de ${tailored.player.name}`
                : ` · items checked against ${tailored.player.name}'s inventory`
              : fr
                ? ` · ${tailored.player.name} ne partage pas son inventaire`
                : ` · ${tailored.player.name} does not share their inventory`
            : ""}
        </p>
      )}

      {next ? (
        <NowPanel
          {...shared}
          next={next}
          chapterTitle={titles.get(next.chapterId) ?? ""}
          builds={builds[next.step.id]}
          check={check}
          show={show}
        />
      ) : (
        <section className="wt-now all-done">
          <div className="wt-now-main">
            <p className="wt-kicker">{fr ? "Terminé" : "All done"}</p>
            <h2>
              {fr
                ? "Toutes les étapes qui comptent sont faites."
                : "Every step that counts is done."}
            </h2>
            <p className="wt-after">
              {fr
                ? "Les étapes optionnelles et les secrets restent à explorer."
                : "Optional steps and secrets are left to explore."}
            </p>
          </div>
        </section>
      )}

      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}

      <section className="wt-route" aria-labelledby="wt-route-title">
        <div className="wt-toolbar">
          <h2 id="wt-route-title">{fr ? "Votre route" : "Your route"}</h2>
          <div className="wt-tools" role="search">
            <input
              type="search"
              aria-label={fr ? "Rechercher dans le guide" : "Search the walkthrough"}
              placeholder={fr ? "Une étape, un objet…" : "A step, an item…"}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            {hasOptional && (
              <button
                type="button"
                className="chip"
                aria-pressed={filters.showOptional}
                onClick={() => setFilter({ showOptional: !filters.showOptional })}
              >
                {fr ? "Optionnelles" : "Optional"}
              </button>
            )}
            {hasSecrets && (
              <button
                type="button"
                className="chip"
                aria-pressed={filters.showSecrets}
                onClick={() => setFilter({ showSecrets: !filters.showSecrets })}
              >
                Secrets
              </button>
            )}
          </div>
        </div>

        {!searching && (
          <div
            className="wt-strip"
            ref={strip}
            role="group"
            aria-label={fr ? "Chapitres" : "Chapters"}
          >
            {chapters.map((c) => {
              const p = chapterProgress(c, done);
              const complete = p.total > 0 && p.done === p.total;
              const here = c.id === next?.chapterId;
              return (
                <button
                  key={c.id}
                  type="button"
                  aria-pressed={c.id === current?.id}
                  className={complete ? "done" : here ? "here" : undefined}
                  onClick={() => setChapterId(c.id)}
                >
                  <b>{c.title}</b>
                  <small>
                    {complete
                      ? fr
                        ? "✓ terminé"
                        : "✓ done"
                      : here
                        ? fr
                          ? `ici · ${p.done}/${p.total}`
                          : `here · ${p.done}/${p.total}`
                        : `${p.done}/${p.total}`}
                  </small>
                  <span className="wt-strip-bar" aria-hidden="true">
                    <b style={{ width: `${p.total ? (p.done / p.total) * 100 : 0}%` }} />
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {searching ? (
          found.length === 0 ? (
            <p className="summary">
              {fr ? "Aucun résultat. " : "Nothing matches. "}
              <button type="button" className="btn ghost small" onClick={() => setQuery("")}>
                {fr ? "Effacer la recherche" : "Clear the search"}
              </button>
            </p>
          ) : (
            <div className="wt-found" aria-live="polite">
              {found.map(({ chapter, steps }) => (
                <section key={chapter.id} className="wt-chapter">
                  <div className="wt-chapter-head">
                    <h3>{chapter.title}</h3>
                  </div>
                  <ol className="wt-steps">{steps.map((s) => row(s, chapter))}</ol>
                </section>
              ))}
            </div>
          )
        ) : (
          current && chapterPanel(current)
        )}

        <p className="wt-legend">
          {(["3d", "key", "ai"] as StepMark[]).map((m) => (
            <span key={m}>
              <span className={`wt-mark m-${m}`}>{MARK[m][lang]}</span> {MARK[m].title[lang]}
            </span>
          ))}
        </p>
      </section>

      {tailored && tailored.skipped.length > 0 && (
        <details className="wt-skipped">
          <summary>
            {fr ? "Passées pour vous" : "Skipped for you"} ({tailored.skipped.length})
          </summary>
          <p className="hint">
            {fr
              ? "L'IA les a retirées de votre route ici uniquement : leurs quêtes restent dans le livre et dans /ql next."
              : "The AI took these out of your route here only: their quests stay in the quest book and in /ql next."}
          </p>
          <ul>
            {tailored.skipped.map(({ step, ref, reason }) => (
              <li key={step.id}>
                <span>
                  <b>{step.title}</b>
                  <small>{reason}</small>
                </span>
                <button
                  type="button"
                  className="btn ghost small"
                  aria-label={fr ? `Afficher ${step.title} à nouveau` : `Show ${step.title} again`}
                  onClick={() => onTailor(ref, "undo")}
                >
                  {fr ? "Afficher" : "Show again"}
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
