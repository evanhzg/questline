import type { EventName, EventPayload } from "@questline/realtime";

type Publish = <E extends EventName>(accountId: string, event: E, payload: EventPayload<E>) => void;

/** The custom server (server.ts) installs the gateway; under plain `next dev` this does nothing. */
export const publish: Publish = (accountId, event, payload) => {
  const p = (globalThis as unknown as { __qlPublish?: Publish }).__qlPublish;
  p?.(accountId, event, payload);
};
