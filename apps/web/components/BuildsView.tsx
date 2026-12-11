"use client";

// The builds library (5.8), reworked in 5.17.1 as a gallery: the builds of your next steps first, big,
// then every build as a tile with its picture, by kind. A tile opens the build's page (3D, what to
// gather, the steps). The AI's drafts and models waiting for the owner fold into one banner on top.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useDeferredValue, useState } from "react";
import type { Build, BuildDraft, BuildKind } from "@questline/minecraft";
import type { WaitingBuilds } from "@/lib/builds";
import {
  buildMatches as matches,
  KIND_LABEL as BUILD_KIND_LABEL,
  KINDS as BUILD_KINDS,
  modelHref,
  stepHref,
  type StepRef,
  type UpcomingBuild,
} from "@/lib/builds-view";
import { BuildThumb } from "./BuildThumb";

function DraftRow({
  draft,
  where,
  ticked,
  toggle,
  baseHref,
}: {
  draft: BuildDraft;
  where?: StepRef;
  ticked: boolean;
  toggle: () => void;
  baseHref: string;
}) {
  const list = (l: { item: string; count: number }[]) =>
    l.map((m) => `${m.count > 1 ? `${m.count} × ` : ""}${m.item}`).join(", ");
  return (
    <li>
      <input
        type="checkbox"
        checked={ticked}
        onChange={toggle}
        aria-label={`Accept ${draft.title}`}
      />
      <div className="wt-body">
        <span className="line-main">
          <b>
            {draft.title} <span className="tag">{BUILD_KIND_LABEL[draft.kind]}</span>
          </b>
          <small>{draft.summary}</small>
        </span>
        {where && (
          <p className="hint">
            Pays off at <Link href={stepHref(where.step, baseHref)}>{where.title}</Link>
          </p>
        )}
        <h4>Place</h4>
        <p className="mono">{list(draft.machines)}</p>
        {draft.materials.length > 0 && (
          <>
            <h4>Also gather</h4>
            <p className="mono">{list(draft.materials)}</p>
          </>
        )}
        <h4>Build it</h4>
        <ol>
          {draft.steps.map((s, i) => (
            <li key={i}>{s}</li>
          ))}
        </ol>
      </div>
    </li>
  );
}

function Review({
  waiting,
  steps,
  baseHref,
}: {
  waiting: WaitingBuilds[];
  steps: Record<string, StepRef>;
  baseHref: string;
}) {
  const router = useRouter();
  const [ticks, setTicks] = useState<Record<string, Set<string>>>(() =>
    Object.fromEntries(waiting.map((w) => [w.id, new Set(w.builds.map((b) => b.key))])),
  );
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const answer = async (id: string, body: object) => {
    setBusy(id);
    setError(null);
    try {
      const res = await fetch(`/api/atmons/builds/${encodeURIComponent(id)}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error(String(res.status));
      router.refresh();
    } catch {
      setError("That answer was not saved. Check your connection and try again.");
    } finally {
      setBusy(null);
    }
  };

  return (
    <section aria-label="Drafts waiting for your review">
      <p className="hint">
        The AI&apos;s drafts that passed the checks. Tick the ones worth keeping; the rest are
        turned down with them.
      </p>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {waiting.map((w) => {
        const picked = ticks[w.id] ?? new Set<string>();
        const flip = (key: string) =>
          setTicks((t) => {
            const next = new Set(t[w.id]);
            if (!next.delete(key)) next.add(key);
            return { ...t, [w.id]: next };
          });
        return (
          <article key={w.id} className="build-proposal">
            <h3>{w.chapterTitle}</h3>
            <ul className="lines build-drafts">
              {w.builds.map((b) => (
                <DraftRow
                  key={b.key}
                  draft={b}
                  where={steps[b.step]}
                  ticked={picked.has(b.key)}
                  toggle={() => flip(b.key)}
                  baseHref={baseHref}
                />
              ))}
            </ul>
            {w.rejected.length > 0 && (
              <details>
                <summary className="hint">
                  {w.rejected.length} more drafts failed the checks
                </summary>
                <ul className="hint">
                  {w.rejected.map((r, i) => (
                    <li key={i}>{r}</li>
                  ))}
                </ul>
              </details>
            )}
            <div className="actions">
              <button
                type="button"
                className="btn"
                disabled={busy !== null || picked.size === 0}
                onClick={() => void answer(w.id, { action: "accept", keys: [...picked] })}
              >
                Accept {picked.size === w.builds.length ? "all" : `${picked.size}`}
              </button>
              <button
                type="button"
                className="btn ghost"
                disabled={busy !== null}
                onClick={() => void answer(w.id, { action: "reject" })}
              >
                Turn all down
              </button>
            </div>
          </article>
        );
      })}
    </section>
  );
}

/** A 3D model from the AI waiting for the owner (5.12). */
export type WaitingModel = { id: string; key: string; title: string; note: string };

const awayLabel = (away: number) =>
  away === 0 ? "Now" : away === 1 ? "Next step" : `In ${away} steps`;

export function BuildsView({
  builds,
  waiting,
  onTheirWay,
  steps,
  models,
  owner,
  upcoming = [],
  newModels = [],
  packKey = "atmons",
  baseHref = "/atmons",
}: {
  builds: Build[];
  waiting: WaitingBuilds[];
  /** Titles accepted but not in the library yet. */
  onTheirWay: string[];
  /** Walkthrough steps by id, for "pays off at". */
  steps: Record<string, StepRef>;
  /** The builds with a 3D model (5.11). */
  models: string[];
  /** The owner adds the 3D models. */
  owner: boolean;
  /** The builds of your next steps (5.17.1). */
  upcoming?: UpcomingBuild[];
  /** The AI's 3D models waiting for the owner. */
  newModels?: WaitingModel[];
  packKey?: string;
  /** Base route for walkthrough and model links (5.17). */
  baseHref?: string;
}) {
  const withModel = new Set(models);
  const byKey = new Map(builds.map((b) => [b.key, b]));
  const [query, setQuery] = useState("");
  const q = useDeferredValue(query.trim());
  const [kind, setKind] = useState<BuildKind | "all">("all");
  const [only3d, setOnly3d] = useState(false);
  const kinds = BUILD_KINDS.filter((k) => builds.some((b) => b.kind === k));
  const shown = builds.filter(
    (b) =>
      (kind === "all" || b.kind === kind) &&
      (!only3d || withModel.has(b.key)) &&
      matches(
        b,
        [...b.machines, ...b.materials].map((m) => m.name),
        q,
      ),
  );
  const next = upcoming.flatMap((u) => {
    const b = byKey.get(u.key);
    return b ? [{ b, away: u.away }] : [];
  });
  const drafts = waiting.reduce((n, w) => n + w.builds.length, 0);
  const toReview = [
    drafts ? `${drafts} build draft${drafts > 1 ? "s" : ""}` : "",
    newModels.length ? `${newModels.length} 3D model${newModels.length > 1 ? "s" : ""}` : "",
  ].filter(Boolean);

  return (
    <>
      {toReview.length > 0 && (
        <details className="review-banner">
          <summary>
            <span className="review-dot" aria-hidden="true" />
            <b>
              {toReview.join(" and ")} from the AI{" "}
              {drafts + newModels.length > 1 ? "wait" : "waits"} for your review
            </b>
            <span className="review-open">Review</span>
          </summary>
          {waiting.length > 0 && <Review waiting={waiting} steps={steps} baseHref={baseHref} />}
          {newModels.length > 0 && (
            <ul className="review-models">
              {newModels.map((m) => (
                <li key={m.id}>
                  <Link href={modelHref(m.key, baseHref)}>{m.title}</Link> <small>{m.note}</small>
                </li>
              ))}
            </ul>
          )}
        </details>
      )}
      {onTheirWay.length > 0 && (
        <p className="hint" aria-live="polite">
          Accepted, joining the library at the runner&apos;s next look: {onTheirWay.join(", ")}.
        </p>
      )}

      {next.length > 0 && (
        <section className="build-next" aria-labelledby="build-next-title">
          <h2 id="build-next-title">For your next steps</h2>
          <ul>
            {next.map(({ b, away }) => {
              const model = withModel.has(b.key);
              const where = steps[b.step];
              return (
                <li key={b.key}>
                  <Link
                    href={modelHref(b.key, baseHref)}
                    className={away === 0 ? "is-now" : undefined}
                  >
                    <span className="build-pic">
                      <BuildThumb build={b.key} model={model} packKey={packKey} />
                      <span className="build-badges">
                        <span className={`build-when${away === 0 ? " is-now" : ""}`}>
                          {awayLabel(away)}
                        </span>
                        {model ? (
                          <span className="wt-mark m-3d">3D</span>
                        ) : (
                          <span className="wt-mark">No 3D yet</span>
                        )}
                      </span>
                    </span>
                    <span className="build-text">
                      <small className="mono">{BUILD_KIND_LABEL[b.kind]}</small>
                      <b>{b.title}</b>
                      {where && <small>{where.title.split(" › ").pop()}</small>}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <section className="build-library" aria-labelledby="build-library-title">
        <div className="wt-toolbar">
          <h2 id="build-library-title">Library</h2>
          {builds.length > 0 && (
            <div className="wt-tools" role="search">
              <input
                type="search"
                aria-label="Search the builds"
                placeholder="A build, a machine…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
          )}
        </div>
        {builds.length === 0 ? (
          <p className="summary">
            No builds yet. The runner drafts them a walkthrough chapter at a time while
            RUNNER_BUILDS is on (deploy/README.md, &quot;Builds library&quot;); each one waits here
            for your review first.
          </p>
        ) : (
          <>
            <div className="chips" role="group" aria-label="Kind">
              <button
                type="button"
                className="chip"
                aria-pressed={kind === "all"}
                onClick={() => setKind("all")}
              >
                All <span className="mono">{builds.length}</span>
              </button>
              {kinds.map((k) => (
                <button
                  key={k}
                  type="button"
                  className="chip"
                  aria-pressed={kind === k}
                  onClick={() => setKind(k)}
                >
                  {BUILD_KIND_LABEL[k]}{" "}
                  <span className="mono">{builds.filter((b) => b.kind === k).length}</span>
                </button>
              ))}
              {withModel.size > 0 && (
                <button
                  type="button"
                  className="chip chip-3d"
                  aria-pressed={only3d}
                  onClick={() => setOnly3d((o) => !o)}
                >
                  Only 3D{" "}
                  <span className="mono">{builds.filter((b) => withModel.has(b.key)).length}</span>
                </button>
              )}
            </div>
            <p className="hint" aria-live="polite">
              {shown.length === builds.length
                ? `${builds.length} builds, in walkthrough order.`
                : `${shown.length} of ${builds.length} builds.`}
            </p>
            <ul className="build-grid">
              {shown.map((b) => {
                const model = withModel.has(b.key);
                return (
                  <li key={b.key} id={b.key}>
                    <Link href={modelHref(b.key, baseHref)}>
                      <BuildThumb build={b.key} model={model} packKey={packKey} />
                      <b>{b.title}</b>
                      <small>
                        {BUILD_KIND_LABEL[b.kind]}
                        {model && (
                          <>
                            {" · "}
                            <span className="m3d">3D</span>
                          </>
                        )}
                      </small>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </section>
    </>
  );
}
