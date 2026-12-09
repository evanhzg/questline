import { db } from "@/lib/db";
import { signedIn } from "@/lib/page";
import { loadPrefs } from "@/lib/prefs";
import { loadAi } from "@/lib/ai";
import { loadAiPlans } from "@/lib/aiPlans";
import { AiPlansSettings } from "@/components/AiPlansSettings";
import { AiSettings } from "@/components/AiSettings";
import { AiUsageSettings } from "@/components/AiUsageSettings";
import { PageHead } from "@/components/PageHead";
import { PreviewNote } from "@/components/Preview";
import { NotifySettings } from "@/components/NotifySettings";
import { PrefsSettings } from "@/components/PrefsSettings";
import { Shell } from "@/components/Shell";
import { ThemeToggle } from "@/components/ThemeToggle";

export const dynamic = "force-dynamic";

const GROUPS = [
  {
    title: "Account",
    rows: [
      ["Devices and tokens", "What can post to your account.", "Manage"],
      ["Your data", "Export it or delete it.", "Export"],
    ],
  },
] as const;

export default async function Settings() {
  const { accountId, socketToken } = await signedIn();
  const [view, ai, plans] = await Promise.all([
    loadPrefs(db(), accountId),
    loadAi(db(), accountId),
    loadAiPlans(db(), accountId),
  ]);
  return (
    <Shell accountId={accountId} socketToken={socketToken}>
      <PageHead kicker="Per account" title="Your" accent="settings" />
      <div className="section-head">
        <h2>
          <em>Appearance</em>
        </h2>
      </div>
      <div className="setting">
        <span>
          <b>Theme</b>
          <small>Moss or parchment, kept on your account.</small>
        </span>
        <ThemeToggle />
      </div>
      <PrefsSettings initial={view} />
      {/* A phone has no rail, so sign out lives here too. */}
      <div className="setting">
        <span>
          <b>Session</b>
          <small>Signed in with Steam.</small>
        </span>
        <form action="/api/auth/logout" method="post">
          <button className="btn ghost">Sign out</button>
        </form>
      </div>
      <section>
        <div className="section-head">
          <h2>
            <em>Notifications</em>
          </h2>
        </div>
        <NotifySettings />
      </section>
      <section>
        <div className="section-head">
          <h2>
            <em>AI</em>
          </h2>
        </div>
        <AiSettings initial={ai} />
      </section>
      <section id="ai-usage">
        <div className="section-head">
          <h2>
            <em>AI usage</em>
          </h2>
        </div>
        <AiUsageSettings initial={ai} />
      </section>
      <section id="ai-plans">
        <div className="section-head">
          <h2>
            <em>AI subscriptions</em>
          </h2>
        </div>
        <AiPlansSettings initial={plans} />
      </section>
      <PreviewNote phase="p4" />
      {GROUPS.map((g) => (
        <section key={g.title}>
          <div className="section-head">
            <h2>
              <em>{g.title}</em>
            </h2>
          </div>
          {g.rows.map(([name, about, action]) => (
            <div className="setting" key={name}>
              <span>
                <b>{name}</b>
                <small>{about}</small>
              </span>
              <button className="btn ghost" disabled>
                {action}
              </button>
            </div>
          ))}
        </section>
      ))}
    </Shell>
  );
}
