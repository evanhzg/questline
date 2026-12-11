// What a friend shares, drawn (7.7): a game's figures, their free time, or a goal. No hooks: it draws
// on the friends page, on game pages and on Home alike.
import type { AvailabilityCard, GameCard, GoalCard } from "@/lib/friends";

const pct = (n: number, of: number) => (of ? Math.min(100, Math.round((n / of) * 100)) : 0);

/** "3 h ago", "2 d ago"; "now" under two minutes. */
export function ago(iso: string | null, now = Date.now()): string {
  if (!iso) return "";
  const min = Math.round((now - Date.parse(iso)) / 60_000);
  if (min < 2) return "now";
  if (min < 60) return `${min} min ago`;
  const h = Math.round(min / 60);
  return h < 48 ? `${h} h ago` : `${Math.round(h / 24)} d ago`;
}

const clock = (iso: string) =>
  new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
/** A window's times, with "tmrw" when it starts on another day than today. */
const windowText = (w: { startsAt: string; endsAt: string }) =>
  `${new Date(w.startsAt).toDateString() === new Date().toDateString() ? "" : "tmrw "}${clock(
    w.startsAt,
  )}–${clock(w.endsAt)}`;

/** Initials on a colour picked from the name, with a dot while they are on. */
export function FriendFace({
  name,
  online,
  src,
}: {
  name: string;
  online?: boolean;
  /** Their Steam picture (7.8); initials without one. */
  src?: string | null;
}) {
  const hue = [...name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
  const initials = name
    .split(/\s+/)
    .map((w) => w[0])
    .join("")
    .slice(0, 2);
  return (
    <span className="face" style={{ ["--hue" as string]: hue }} aria-hidden="true">
      {src ? <img src={src} alt="" loading="lazy" /> : initials}
      {online !== undefined && <i className={online ? "on" : ""} />}
    </span>
  );
}

export function GameWidget({ card, mine }: { card: GameCard; mine?: GameCard }) {
  return (
    <div className="fw game">
      <div className="fw-top">
        <span className="eyebrow">{card.label}</span>
        <b>
          {card.n}
          <small>
            {card.unit === "%" ? "%" : ` / ${card.of} ${card.unit}`}
            {mine && ` · you ${mine.n}${mine.unit === "%" ? "%" : ""}`}
          </small>
        </b>
      </div>
      <div className="meter" aria-hidden="true">
        <b style={{ width: `${pct(card.n, card.of)}%` }} />
      </div>
      {mine && (
        <div className="meter mine" title={`You: ${mine.n}`} aria-label={`You: ${mine.n}`}>
          <b style={{ width: `${pct(mine.n, mine.of)}%` }} />
        </div>
      )}
      {card.lastPlayed && <small className="fw-foot">played {ago(card.lastPlayed)}</small>}
    </div>
  );
}

/** The next 24 hours as a bar: free windows lit, now at the left edge. */
export function FreeTimeWidget({
  card,
  now = Date.now(),
}: {
  card: AvailabilityCard;
  now?: number;
}) {
  const span = 24 * 3_600_000;
  const at = (iso: string) => Math.max(0, Math.min(100, ((Date.parse(iso) - now) / span) * 100));
  return (
    <div className="fw free">
      <div className="fw-top">
        <span className="eyebrow">Free time</span>
        <b className={card.now === "free" ? "is-free" : undefined}>
          {card.now === "free" ? "Free" : "Busy"}
          {card.until && <small> until {clock(card.until)}</small>}
        </b>
      </div>
      <div className="day-bar" aria-label="Free windows in the next 24 hours">
        {card.windows.map((w) => (
          <i
            key={w.startsAt}
            style={{ left: `${at(w.startsAt)}%`, width: `${at(w.endsAt) - at(w.startsAt)}%` }}
            title={windowText(w)}
          />
        ))}
      </div>
      <small className="fw-foot">
        {card.windows.slice(0, 2).map(windowText).join(" · ") || "No free window soon"}
      </small>
    </div>
  );
}

export function GoalWidget({ card }: { card: GoalCard }) {
  return (
    <div className="fw goal">
      <div className="fw-top">
        <span className="eyebrow">Goal</span>
        <span className={`tag ${card.status === "DOING" ? "on" : ""}`}>
          {card.status === "DONE" ? "Done" : card.status === "DOING" ? "Active" : "Queued"}
        </span>
      </div>
      <b className="fw-title">{card.title}</b>
      {card.subtasks > 0 && (
        <div className="meter amber" aria-label={`${card.subtasksDone} of ${card.subtasks} steps`}>
          <b style={{ width: `${pct(card.subtasksDone, card.subtasks)}%` }} />
        </div>
      )}
    </div>
  );
}

export function SharedWidget({ scope, data }: { scope: string; data: unknown }) {
  if (scope === "availability") return <FreeTimeWidget card={data as AvailabilityCard} />;
  if (scope.startsWith("game:")) return <GameWidget card={data as GameCard} />;
  return <GoalWidget card={data as GoalCard} />;
}
