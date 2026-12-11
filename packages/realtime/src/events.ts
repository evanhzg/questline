/**
 * Live-update events. They are invalidation signals, not data: a client that gets one
 * refetches through the authenticated API, so the API stays the only authority on what a
 * person may see. Payloads carry ids only.
 */
export interface ServerToClientEvents {
  "task.changed": (p: { taskId: string; deleted?: boolean }) => void;
  "progress.changed": (p: { nodeId: string }) => void;
  "reading.changed": (p: { readingId: string }) => void;
  "plan.changed": (p: { day: string }) => void;
  /** The weekly template, a date's exception, the time zone or a calendar feed changed. */
  "availability.changed": (p: {
    what: "template" | "day" | "zone" | "calendars";
    day?: string;
  }) => void;
  "proposal.changed": (p: { proposalId: string }) => void;
  /** Questline Link reported a linked player's situation (5.9). */
  "situation.changed": (p: { player: string }) => void;
  "ai.budget": (p: { fiveHourPct: number; weekPct: number; mode: AiBudgetMode }) => void;
  /** A friend came online or left, shared something or stopped, or the friendship changed (7.7). */
  "friends.changed": (p: { friendId: string }) => void;
  /** New CS2 matches were read for this account (6.1). */
  "cs2.changed": (p: { added: number }) => void;
}

export type AiBudgetMode = "normal" | "lean" | "paused";

/** Clients only listen; they send nothing except the handshake. */
export interface ClientToServerEvents {}

export interface SocketData {
  accountId: string;
}

export type EventName = keyof ServerToClientEvents;
export type EventPayload<E extends EventName> = Parameters<ServerToClientEvents[E]>[0];

export const accountRoom = (accountId: string): string => `account:${accountId}`;
