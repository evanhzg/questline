import { signedIn } from "@/lib/page";
import { PageHead } from "@/components/PageHead";
import { PreviewNote } from "@/components/Preview";
import { Shell } from "@/components/Shell";

export const dynamic = "force-dynamic";

const FRIENDS = [
  { name: "Player Two", doing: "Free from 21:00", shares: "Availability", online: true },
  {
    name: "Player Three",
    doing: "Working on a Minecraft quest line",
    shares: "One goal",
    online: true,
  },
  { name: "Player Four", doing: "Last seen 3h ago", shares: "Nothing shared", online: false },
];

export default async function Friends() {
  const { accountId, socketToken } = await signedIn();
  return (
    <Shell accountId={accountId} socketToken={socketToken}>
      <PageHead kicker="Invite only · sharing off by default" title="Your" accent="friends">
        <button className="btn" disabled>
          Invite a friend
        </button>
      </PageHead>
      <PreviewNote phase="p8" />
      <div className="section-head">
        <h2>
          Your <em>group</em>
        </h2>
        <span className="mono">2 online</span>
      </div>
      <ul className="rows">
        {FRIENDS.map((f) => (
          <li key={f.name} className={f.online ? undefined : "fixed"}>
            <span className="when">{f.online ? "online" : "offline"}</span>
            <span className="what">
              <b>{f.name}</b>
              <small>{f.doing}</small>
            </span>
            <span className="tag">{f.shares}</span>
          </li>
        ))}
      </ul>
    </Shell>
  );
}
