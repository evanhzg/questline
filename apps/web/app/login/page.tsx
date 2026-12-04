/* eslint-disable @next/next/no-img-element */
const messages: Record<string, string> = {
  state: "The sign-in expired. Try again.",
  steam: "Steam could not confirm the sign-in.",
  invite: "Questline is invite-only. Ask for an invite link.",
};

export default async function Login({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; invite?: string }>;
}) {
  const { error, invite } = await searchParams;
  const href = invite ? `/api/auth/steam?invite=${encodeURIComponent(invite)}` : "/api/auth/steam";
  return (
    <main className="login">
      <img src="/logo.png" alt="Questline" />
      <h1>Questline</h1>
      {error && <p className="error">{messages[error] ?? "Sign-in failed."}</p>}
      <p>
        <a href={href}>
          <button className="primary">Sign in with Steam</button>
        </a>
      </p>
    </main>
  );
}
