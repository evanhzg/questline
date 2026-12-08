import { ThemeToggle } from "@/components/ThemeToggle";

const messages: Record<string, string> = {
  state: "The sign-in took too long. Select Sign in with Steam to try again.",
  steam: "Steam could not confirm the sign-in. Try again in a moment.",
  invite: "This account has no invite yet. Ask the owner for an invite link, then open it.",
};

export default async function Login({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; invite?: string }>;
}) {
  const { error, invite } = await searchParams;
  const href = invite ? `/api/auth/steam?invite=${encodeURIComponent(invite)}` : "/api/auth/steam";
  return (
    <main className="gate">
      <ThemeToggle className="gate-theme" />
      <div className="gate-art">
        <span className="seal" role="img" aria-label="Questline compass" />
      </div>
      <div className="gate-form">
        <p className="kicker">Invite only</p>
        <h1>
          Sign in to <em>Questline</em>
        </h1>
        <p>Track your progress across games and projects, and pick up where you left off.</p>
        {error && (
          <p className="error" role="alert">
            {messages[error] ?? "Sign-in failed. Try again."}
          </p>
        )}
        <a className="btn" href={href}>
          Sign in with Steam
        </a>
        <p className="help">Version {process.env.QUESTLINE_RELEASE}</p>
      </div>
    </main>
  );
}
