/* eslint-disable @next/next/no-img-element */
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
      <div className="gate-seal">
        <img src="/logo.png" alt="" />
      </div>
      <div>
        <h1>Questline</h1>
        <p>Your quest log for games and projects. Pick up where you left off.</p>
        {error && (
          <p className="error" role="alert">
            {messages[error] ?? "Sign-in failed. Try again."}
          </p>
        )}
        <a className="btn" href={href}>
          Sign in with Steam
        </a>
        <p className="help">Questline is invite-only.</p>
      </div>
    </main>
  );
}
