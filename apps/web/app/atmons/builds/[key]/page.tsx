import Link from "next/link";
import { notFound } from "next/navigation";
import type { Build } from "@questline/minecraft";
import { PageHead } from "@/components/PageHead";
import { Shell } from "@/components/Shell";
import { StructureReview } from "@/components/StructureReview";
import { StructureUpload } from "@/components/StructureUpload";
import { StructureViewer } from "@/components/StructureViewer";
import { currentGamePack } from "@/lib/atmons-route";
import { stepRefs } from "@/lib/builds";
import { buildHref, stepHref } from "@/lib/builds-view";
import { db } from "@/lib/db";
import { signedIn } from "@/lib/page";
import {
  lastUpload,
  loadStructureView,
  maySendStructures,
  structureView,
  waitingStructures,
} from "@/lib/structures";

export const dynamic = "force-dynamic";

/** A library build in 3D (5.11): the viewer, what to gather, and the written steps beside it. */
export default async function BuildPage({ params }: { params: Promise<{ key: string }> }) {
  const { key } = await params;
  const { accountId, socketToken } = await signedIn();
  const pack = await currentGamePack(db());
  if (!pack) notFound();
  const row = await db().packBuild.findUnique({
    where: { packId_key: { packId: pack.id, key } },
    select: { content: true },
  });
  if (!row) notFound();
  const build = row.content as unknown as Build;
  const [view, owner, steps] = await Promise.all([
    loadStructureView(db(), pack.id, key),
    maySendStructures(db(), accountId),
    stepRefs(db(), pack.id),
  ]);
  const [upload, waiting] = owner
    ? await Promise.all([
        lastUpload(db(), accountId, pack.id, key),
        waitingStructures(db(), accountId, pack.id),
      ])
    : [null, []];
  // The AI's model of this build waiting for the owner (5.12), drawn the same way.
  const proposed = waiting.find((w) => w.key === key) ?? null;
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
      <PageHead kicker="Builds · in 3D" title={words.join(" ")} accent={accent}>
        <Link className="btn ghost" href={buildHref(key)}>
          All builds
        </Link>
      </PageHead>
      <p className="summary">{build.summary}</p>
      {where && (
        <p className="hint">
          Pays off at <Link href={stepHref(where.step)}>{where.title}</Link>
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
                In game, <code>/ql ghost {key}</code> places it as a see-through guide only you see;
                a storage linked to it builds it from what it holds.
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
              <StructureUpload build={key} replace={Boolean(view)} />
              <p className="hint">
                Or in game, as an operator with Questline Link: stand on one corner and type{" "}
                <code>/ql capture pos1</code>, on the opposite corner <code>/ql capture pos2</code>,
                then <code>/ql capture {key}</code>. A box up to 64 blocks a side.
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
