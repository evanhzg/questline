// The real senders for notifyTick: the Prisma store, Web Push (VAPID keys from the environment, never
// the repo) and ntfy.
import * as webpushNs from "web-push";
import { asAccount, type Db } from "@questline/db";
import { readNotify, type DueNotice, type NoticeBlock } from "@questline/planner/notify";
import { accountZone } from "@questline/planner/store";
import type { NotifyDeps, PushTarget } from "./notify";

// web-push is CommonJS: under Node's ESM loader its API is on `default`, which tsc does not see.
const webpush: typeof webpushNs =
  (webpushNs as unknown as { default?: typeof webpushNs }).default ?? webpushNs;

export function prismaNotify(
  db: Db,
  accountId: string,
  env: Record<string, string | undefined>,
  log: (m: string) => void,
): NotifyDeps {
  const vapid =
    env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY
      ? {
          publicKey: env.VAPID_PUBLIC_KEY,
          privateKey: env.VAPID_PRIVATE_KEY,
          subject: env.VAPID_SUBJECT || env.APP_URL || "mailto:noreply@localhost.invalid",
        }
      : null;
  if (!vapid)
    log("VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY are not set: no Web Push (deploy/README.md)");
  return {
    log,
    zone: async () => (await accountZone(db, accountId)).tz,
    settings: () =>
      asAccount(db, accountId, async (tx) =>
        readNotify(
          (await tx.account.findUnique({ where: { id: accountId }, select: { notify: true } }))
            ?.notify,
        ),
      ),
    blocks: (from, to) =>
      asAccount(db, accountId, async (tx) => {
        const rows = await tx.block.findMany({
          where: { dayPlan: { accountId }, endsAt: { gt: from }, startsAt: { lt: to } },
          include: { task: { select: { title: true } } },
          take: 100,
        });
        return rows.map((b): NoticeBlock => ({
          id: b.id,
          startsAt: b.startsAt,
          endsAt: b.endsAt,
          status: b.status,
          title: b.task?.title ?? null,
          goal: b.goal,
        }));
      }),
    sent: (ids) =>
      asAccount(db, accountId, async (tx) => {
        const rows = await tx.notice.findMany({ where: { accountId, blockId: { in: ids } } });
        return new Set(rows.map((r) => `${r.blockId}|${r.kind}`));
      }),
    record: (n: DueNotice) =>
      asAccount(db, accountId, async (tx) => {
        const { count } = await tx.notice.createMany({
          data: [
            {
              accountId,
              blockId: n.blockId,
              kind: n.kind,
              title: n.title,
              body: n.body,
              dueAt: n.dueAt,
            },
          ],
          skipDuplicates: true,
        });
        return count === 1;
      }),
    subscriptions: () =>
      asAccount(db, accountId, (tx) =>
        tx.pushSubscription.findMany({
          where: { accountId },
          select: { endpoint: true, p256dh: true, auth: true },
        }),
      ),
    dropSubscription: async (endpoint) => {
      await asAccount(db, accountId, (tx) =>
        tx.pushSubscription.deleteMany({ where: { accountId, endpoint } }),
      );
    },
    sendPush: vapid
      ? async (to: PushTarget, n) => {
          await webpush.sendNotification(
            { endpoint: to.endpoint, keys: { p256dh: to.p256dh, auth: to.auth } },
            JSON.stringify({
              title: n.title,
              body: n.body,
              tag: `${n.blockId}|${n.kind}`,
              url: n.kind === "end" ? "/planner" : "/now",
            }),
            { vapidDetails: vapid, TTL: 600 },
          );
        }
      : undefined,
    sendNtfy: async (cfg, n) => {
      // JSON publish, so a title with accents is sent as it is.
      const click = env.APP_URL
        ? `${env.APP_URL}${n.kind === "end" ? "/planner" : "/now"}`
        : undefined;
      const res = await fetch(cfg.server, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          topic: cfg.topic,
          title: n.title,
          message: n.body,
          tags: ["crossed_swords"],
          click,
        }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) throw new Error(`ntfy answered ${res.status}`);
    },
  };
}
