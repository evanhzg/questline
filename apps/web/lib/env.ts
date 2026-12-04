/** Read lazily so that building the app does not need secrets. */
export function env(name: "SESSION_SECRET" | "APP_URL" | "DATABASE_URL"): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

export const ownerSteamId = () => process.env.OWNER_STEAM_ID || undefined;
