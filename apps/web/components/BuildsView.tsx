"use client";

// The builds and automation library (5.8): the builds you accepted, by kind, with what to place, what
// else to gather, what the machines cost from the pack's recipe files, the build steps, and a link to
// the walkthrough step where each pays off. Above them, the AI's checked drafts waiting for your answer.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useDeferredValue, useState } from "react";
import type { Build, BuildDraft, BuildKind, BuildPart } from "@questline/minecraft";
import type { WaitingBuilds } from "@/lib/builds";
import {
  buildMatches as matches,
  KIND_LABEL as BUILD_KIND_LABEL,
  KINDS as BUILD_KINDS,
  modelHref,
  stepHref,
  type StepRef,
} from "@/lib/builds-view";

function Parts({ parts }: { parts: BuildPart[] }) {
  return (
    <ul>
      {parts.map((p) => (
        <li key={p.item}>
          {p.count > 1 ? `${p.count} × ` : ""}
          {p.name}
          {p.scripted && (
            <small className="wt-source">
              Recipe may differ: the pack&apos;s scripts change it
            </small>
          )}
        </li>
      ))}
    </ul>
  );
}

function BuildCard({
  build,
  where,
  model,
  owner,
  baseHref,
}: {
  build: Build;
  where?: StepRef;
  /** It has a 3D model (5.11). */
  model: boolean;
  owner: boolean;
  baseHref: string;
}) {
  const [open, setOpen] = useState(false);
  const panel = `build-${build.key}`;
  return (
    <li id={build.key}>
      <span className="tag boxed">{BUILD_KIND_LABEL[build.kind]}</span>
      <button
        type="button"
        className="wt-open"
        aria-expanded={open}
        aria-controls={panel}
        onClick={() => setOpen((o) => !o)}
      >
        <span className="line-main">
          <b>
            {build.title}
            {model && <span className="tag">3D</span>}
          </b>
          <small>{build.summary}</small>
        </span>
        <span className="wt-caret" aria-hidden="true">
          {open ? "−" : "+"}
        </span>
      </button>
      {open && (
        <div className="wt-body" id={panel}>
          {where && (
            <p className="hint">
              Pays off at <Link href={stepHref(where.step, baseHref)}>{where.title}</Link>
            </p>
          )}
          {(model || owner) && (
            <p>
              <Link className="btn small" href={modelHref(build.key, baseHref)}>
                {model ? "See it in 3D" : "Add a 3D model"}
              </Link>
            </p>
          )}
          <h4>Place</h4>
          <Parts parts={build.machines} />
          {build.materials.length > 0 && (
            <>
              <h4>Also gather</h4>
              <Parts parts={build.materials} />
            </>
          )}
          {build.cost.length > 0 && (
            <>
              <h4>The machines cost</h4>
              <ul>
                {build.cost.map((c) => (
                  <li key={c.item ?? c.tag}>
                    {c.count} × {c.name}
                  </li>
                ))}
              </ul>
              <small className="wt-source">
                One recipe down,{" "}
                {build.machines.some((m) => m.recipe) &&
                build.machines.every((m) => !m.recipe || m.recipe.exported)
                  ? "as the server loads it"
                  : "from the pack's recipe files"}
                {build.costGaps.noRecipe.length
                  ? `; no recipe found for ${build.costGaps.noRecipe.join(", ")}`
                  : ""}
                {build.costGaps.scripted.length
                  ? `; may differ for ${build.costGaps.scripted.join(", ")}`
                  : ""}
                .
              </small>
            </>
          )}
          <h4>Build it</h4>
          <ol>
            {build.steps.map((s, i) => (
              <li key={i}>{s}</li>
            ))}
          </ol>
          <small className="wt-source">
            {build.source === "questline" ? (
              "A classic, written into the library by Questline."
            ) : (
              <>
                Drafted by the AI, checked against the pack&apos;s items, accepted
                {build.accepted ? ` on ${build.accepted.slice(0, 10)}` : ""}.
              </>
            )}
          </small>
        </div>
      )}
    </li>
  );
}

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
    <section aria-labelledby="builds-review">
      <h2 id="builds-review">Waiting for your review</h2>
      <p className="hint">
        The AI&apos;s drafts that passed the checks: real walkthrough steps and items the pack has.
        Tick the ones worth keeping; the rest are turned down with them. Accepted builds join the
        library at the runner&apos;s next look, with what the machines cost.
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

export function BuildsView({
  builds,
  waiting,
  onTheirWay,
  steps,
  models,
  owner,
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
  /** Base route for walkthrough and model links (5.17). */
  baseHref?: string;
}) {
  const withModel = new Set(models);
  const [query, setQuery] = useState("");
  const q = useDeferredValue(query.trim());
  const [kind, setKind] = useState<BuildKind | "all">("all");
  const kinds = BUILD_KINDS.filter((k) => builds.some((b) => b.kind === k));
  const shown = builds.filter(
    (b) =>
      (kind === "all" || b.kind === kind) &&
      matches(
        b,
        [...b.machines, ...b.materials].map((m) => m.name),
        q,
      ),
  );

  return (
    <>
      {waiting.length > 0 && <Review waiting={waiting} steps={steps} baseHref={baseHref} />}
      {onTheirWay.length > 0 && (
        <p className="hint" aria-live="polite">
          Accepted, joining the library at the runner&apos;s next look: {onTheirWay.join(", ")}.
        </p>
      )}
      <h2>Library</h2>
      {builds.length === 0 ? (
        <p className="summary">
          No builds yet. The runner drafts them a walkthrough chapter at a time while RUNNER_BUILDS
          is on (deploy/README.md, &quot;Builds library&quot;); each one waits here for your review
          first.
        </p>
      ) : (
        <>
          <div className="finder" role="search">
            <input
              type="search"
              aria-label="Search the builds"
              placeholder="Search builds, machines and steps"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <div className="choices" role="group" aria-label="Kind">
              <button type="button" aria-pressed={kind === "all"} onClick={() => setKind("all")}>
                All
              </button>
              {kinds.map((k) => (
                <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)}>
                  {BUILD_KIND_LABEL[k]}
                </button>
              ))}
            </div>
          </div>
          <p className="hint" aria-live="polite">
            {shown.length === builds.length
              ? `${builds.length} builds, in walkthrough order.`
              : `${shown.length} of ${builds.length} builds match.`}
          </p>
          <ul className="lines builds">
            {shown.map((b) => (
              <BuildCard
                key={b.key}
                build={b}
                where={steps[b.step]}
                model={withModel.has(b.key)}
                owner={owner}
                baseHref={baseHref}
              />
            ))}
          </ul>
        </>
      )}
    </>
  );
}
