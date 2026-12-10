// A linked player's situation in game (5.9), as Questline Link last reported it: where they are, what
// they hold, their Pokédex, their recipe book, and advancements per mod. Server-rendered; a kind the
// server or the player does not share says so.
import { dimensionName, type SituationView } from "@/lib/situation";

const ago = (iso: string, now: number) => {
  if (!iso) return "";
  const m = Math.max(0, Math.round((now - new Date(iso).getTime()) / 60_000));
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h} h ago` : `${Math.round(h / 24)} days ago`;
};

const n = (x: number) => x.toLocaleString("en-US");

export function SituationCard({ views, now }: { views: SituationView[]; now: number }) {
  if (!views.length) return null;
  return (
    <section className="situation" aria-labelledby="situation-head">
      <h2 id="situation-head">In game</h2>
      {views.map((v) => (
        <details key={v.player} className="situation-player">
          <summary>
            <b>{v.name}</b>{" "}
            <small>
              {[
                v.place
                  ? `${dimensionName(v.place.dimension)}, chunk ${v.place.chunkX}, ${v.place.chunkZ}`
                  : "",
                v.inventory ? `${n(v.inventory.distinct)} kinds of items` : "",
                v.pokedex ? `Pokédex ${n(v.pokedex.caught)} caught, ${n(v.pokedex.seen)} seen` : "",
                v.recipes ? `${n(v.recipes.count)} recipes` : "",
                `updated ${ago(v.updatedAt, now)}`,
              ]
                .filter(Boolean)
                .join(" · ")}
            </small>
          </summary>
          <div className="wt-body">
            <h4>Carrying</h4>
            {v.inventory ? (
              <>
                <ul>
                  {v.inventory.top.map((i) => (
                    <li key={i.item}>
                      {n(i.count)} × {i.name}
                    </li>
                  ))}
                </ul>
                <small className="wt-source">
                  {n(v.inventory.total)} items in all: inventory, armour, offhand and ender chest (
                  {ago(v.inventory.at, now)}).
                </small>
              </>
            ) : (
              <p className="hint">Not shared.</p>
            )}
            <h4>Tech milestones</h4>
            {v.milestones.length ? (
              <ul>
                {v.milestones.slice(0, 10).map((m) => (
                  <li key={m.mod}>
                    {m.mod}: {n(m.count)} advancement{m.count === 1 ? "" : "s"}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="hint">No advancements reported yet.</p>
            )}
            {!v.place && <p className="hint">Where you are is not shared.</p>}
            {!v.pokedex && <p className="hint">The Pokédex is not shared.</p>}
            {!v.recipes && <p className="hint">The recipe book is not shared.</p>}
            <small className="wt-source">
              Sent by Questline Link on your server. In game, /ql share shows and changes what is
              sent.
            </small>
          </div>
        </details>
      ))}
    </section>
  );
}
