// Home's friends strip (7.7): who is on now, and what friends shared since you last looked.
import Link from "next/link";
import { db } from "@/lib/db";
import { friendsGlance } from "@/lib/friends";
import { ago, FriendFace } from "./FriendCard";

export async function FriendsStrip({ accountId, seenAt }: { accountId: string; seenAt: string }) {
  const g = await friendsGlance(db(), accountId, seenAt).catch(() => null);
  if (!g || !g.friends) return null;
  return (
    <Link href="/friends" className="friends-strip" aria-label="Friends">
      <span className="faces">
        {g.online.slice(0, 5).map((f) => (
          <FriendFace key={f.id} name={f.name} online src={f.avatarUrl} />
        ))}
        <small className="mono">
          {g.online.length ? `${g.online.length} online` : "nobody on"}
        </small>
      </span>
      {g.news.map((n) => (
        <span key={`${n.friend}${n.at}`} className="news">
          <b>{n.friend}</b> shared {n.what}
          <small className="mono"> {ago(n.at)}</small>
        </span>
      ))}
    </Link>
  );
}
