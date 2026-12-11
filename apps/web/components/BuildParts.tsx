// What a build is made of (5.8, on the build's page since 5.17.1): the machines to place, what else to
// gather, and what the machines cost from the pack's recipes.
import type { Build, BuildPart } from "@questline/minecraft";

function Parts({ parts }: { parts: BuildPart[] }) {
  return (
    <ul className="build-materials">
      {parts.map((p) => (
        <li key={p.item}>
          <span className="mono">{p.count}×</span> {p.name}
          {p.scripted && (
            <small className="wt-source"> · the pack&apos;s scripts may change its recipe</small>
          )}
        </li>
      ))}
    </ul>
  );
}

export function BuildParts({ build }: { build: Build }) {
  return (
    <>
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
          <ul className="build-materials">
            {build.cost.map((c) => (
              <li key={c.item ?? c.tag}>
                <span className="mono">{c.count}×</span> {c.name}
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
    </>
  );
}
