// A game page's friends row (7.7): each friend who shares this game with you, their figures beside
// yours. Nothing at all when nobody shares it.
import Link from "next/link";
import { db } from "@/lib/db";
import { friendCardsFor, type GameCard } from "@/lib/friends";
import { gameSummaries } from "@/lib/game-summaries";
import { FriendFace, GameWidget } from "./FriendCard";

export async function FriendsOnGame({
  accountId,
  gameKey,
}: {
  accountId: string;
  gameKey: string;
}) {
  const friends = await friendCardsFor(db(), accountId, `game:${gameKey}`).catch(() => []);
  if (!friends.length) return null;
  const [mine] = await gameSummaries(db(), accountId, [gameKey]);
  return (
    <section className="friends-on-game" aria-label="Friends on this game">
      <Link href="/friends" className="eyebrow">
        Friends
      </Link>
      <ul>
        {friends
          .sort((a, b) => (b.data as GameCard).n - (a.data as GameCard).n)
          .map((f) => (
            <li key={f.id}>
              <FriendFace name={f.name} online={f.online} src={f.avatarUrl} />
              <Link className="who" href={`/u/${f.handle}`}>
                <b>{f.name}</b>
              </Link>
              <GameWidget card={f.data as GameCard} mine={mine} />
            </li>
          ))}
      </ul>
    </section>
  );
}
