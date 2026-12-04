/** Who may sign in. Questline is invite-only: the owner, existing accounts, and people with a valid invite. */
export type LoginDecision =
  | "sign-in" // account exists
  | "create-owner" // first sign-in of the owner's Steam ID
  | "create-from-invite" // new friend with a valid, unused invite
  | "deny";

export function decideLogin(input: {
  steamId: string;
  ownerSteamId: string | undefined;
  accountExists: boolean;
  inviteValid: boolean;
}): LoginDecision {
  if (input.accountExists) return "sign-in";
  if (input.ownerSteamId && input.steamId === input.ownerSteamId) return "create-owner";
  if (input.inviteValid) return "create-from-invite";
  return "deny";
}
