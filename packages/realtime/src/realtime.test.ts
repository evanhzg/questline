import { afterEach, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { connectRealtime, createRealtime, type Realtime, type RealtimeClient } from "./index.js";

const tokens: Record<string, string> = { "token-a": "acc-a", "token-b": "acc-b" };
const authenticate = async (t: string) => (tokens[t] ? { accountId: tokens[t] } : null);

let http: Server;
let rt: Realtime;
const clients: RealtimeClient[] = [];

const presence: [string, boolean][] = [];

async function start(): Promise<string> {
  http = createServer();
  presence.length = 0;
  rt = createRealtime({
    authenticate,
    httpServer: http,
    onPresence: (id, on) => presence.push([id, on]),
  });
  await new Promise<void>((r) => http.listen(0, r));
  return `http://localhost:${(http.address() as AddressInfo).port}`;
}

const connect = (url: string, token: string) => {
  const c = connectRealtime(url, token);
  clients.push(c);
  return c;
};

const once = <T>(c: RealtimeClient, event: "connect" | "connect_error" | "task.changed") =>
  new Promise<T>((resolve) => (c as any).once(event, resolve));

afterEach(async () => {
  clients.splice(0).forEach((c) => c.close());
  await rt.close();
});

describe("realtime gateway", () => {
  it("refuses a connection without a valid token", async () => {
    const url = await start();
    const bad = connect(url, "nope");
    const err = await once<Error>(bad, "connect_error");
    expect(err.message).toBe("unauthorized");
  });

  it("delivers an event to every screen of the account", async () => {
    const url = await start();
    const a1 = connect(url, "token-a");
    const a2 = connect(url, "token-a");
    await Promise.all([once(a1, "connect"), once(a2, "connect")]);
    const got = Promise.all([
      once<{ taskId: string }>(a1, "task.changed"),
      once<{ taskId: string }>(a2, "task.changed"),
    ]);
    rt.publish("acc-a", "task.changed", { taskId: "t1" });
    expect(await got).toEqual([{ taskId: "t1" }, { taskId: "t1" }]);
  });

  it("never delivers one account's events to another", async () => {
    const url = await start();
    const a = connect(url, "token-a");
    const b = connect(url, "token-b");
    await Promise.all([once(a, "connect"), once(b, "connect")]);
    let leaked = false;
    b.on("task.changed", () => (leaked = true));
    const received = once(a, "task.changed");
    rt.publish("acc-a", "task.changed", { taskId: "t1" });
    await received;
    await new Promise((r) => setTimeout(r, 100));
    expect(leaked).toBe(false);
  });

  it("says an account is online from its first screen to its last (7.7)", async () => {
    const url = await start();
    const a1 = connect(url, "token-a");
    const a2 = connect(url, "token-a");
    await Promise.all([once(a1, "connect"), once(a2, "connect")]);
    expect(rt.online("acc-a")).toBe(true);
    expect(rt.online("acc-b")).toBe(false);
    a1.close();
    await new Promise((r) => setTimeout(r, 100));
    expect(rt.online("acc-a")).toBe(true);
    a2.close();
    await new Promise((r) => setTimeout(r, 100));
    expect(rt.online("acc-a")).toBe(false);
    expect(presence).toEqual([
      ["acc-a", true],
      ["acc-a", false],
    ]);
  });
});
