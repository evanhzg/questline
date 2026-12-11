import Link from "next/link";
import { notFound } from "next/navigation";
import { FriendFace, SharedWidget } from "@/components/FriendCard";
import { ProfilePreview } from "@/components/ProfilePreview";
import { Shell } from "@/components/Shell";
import { db } from "@/lib/db";
import { refreshCards } from "@/lib/friends";
import { signedIn } from "@/lib/page";
import { profileView } from "@/lib/profile";

export const dynamic = "force-dynamic";

const month = (iso: string) =>
  new Date(iso).toLocaleDateString("en-GB", { month: "short", year: "numeric" });

/** A profile (7.8): yours, with what each friend sees; or a friend's, with what they share with you. */
export default async function Profile({ params }: { params: Promise<{ handle: string }> }) {
  const { accountId, socketToken } = await signedIn();
  const { handle } = await params;
  await refreshCards(db(), accountId).catch(() => undefined);
  const view = await profileView(db(), accountId, decodeURIComponent(handle));
  // No such handle, or a block between you: the same answer.
  if (!view) notFound();
  const who = view.kind === "mine" ? view.me : view.kind === "friend" ? view.friend : view.member;
  return (
    <Shell accountId={accountId} socketToken={socketToken}>
      <div className="profile-hero">
        <FriendFace
          name={who.displayName}
          src={who.avatarUrl}
          online={view.kind === "friend" ? view.friend.online : undefined}
        />
        <div>
          <h1>{who.displayName}</h1>
          <span className="mono">@{who.handle}</span>
          <span className="tag">
            {view.kind === "friend"
              ? `friends since ${month(view.friend.since)}`
              : `member since ${month(view.kind === "mine" ? view.me.memberSince : view.member.memberSince)}`}
          </span>
        </div>
        {view.kind === "mine" && (
          <Link className="btn ghost" href="/settings#profile">
            Edit
          </Link>
        )}
      </div>
      <div className="section-head">
        <h2>
          {view.kind === "mine" ? (
            <>
              Seen <em>by</em>
            </>
          ) : view.kind === "member" ? (
            <>
              Not <em>friends</em>
            </>
          ) : (
            <>
              Shared <em>with you</em>
            </>
          )}
        </h2>
      </div>
      {view.kind === "mine" ? (
        <ProfilePreview previews={JSON.parse(JSON.stringify(view.previews))} />
      ) : view.kind === "member" ? (
        <p className="empty">Only friends see what {who.displayName} tracks.</p>
      ) : view.cards.length ? (
        <div className="profile-cards">
          {view.cards.map((c) => (
            <SharedWidget key={c.scope} scope={c.scope} data={c.data} />
          ))}
        </div>
      ) : (
        <p className="empty">Shares nothing with you yet.</p>
      )}
    </Shell>
  );
}
