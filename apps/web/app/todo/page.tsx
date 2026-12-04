/* eslint-disable @next/next/no-img-element */
import { redirect } from "next/navigation";
import { signSession } from "@questline/auth";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { currentAccountId } from "@/lib/session";
import { listTasks } from "@/lib/tasks";
import { TodoTable } from "@/components/TodoTable";

export const dynamic = "force-dynamic";

export default async function Todo() {
  const accountId = await currentAccountId();
  if (!accountId) redirect("/login");
  const [account, tasks] = await Promise.all([
    db().account.findUniqueOrThrow({ where: { id: accountId }, select: { displayName: true } }),
    listTasks(db(), accountId),
  ]);
  // A short-lived token for the live-update socket; the session cookie itself stays httpOnly.
  const socketToken = signSession(accountId, env("SESSION_SECRET"), 3600);
  return (
    <main className="shell">
      <header className="mast">
        <span className="seal">
          <img src="/logo.png" alt="" />
        </span>
        <span className="name">Questline</span>
        <span>{account.displayName}</span>
        <form action="/api/auth/logout" method="post">
          <button className="quiet">Sign out</button>
        </form>
      </header>
      <TodoTable initial={JSON.parse(JSON.stringify(tasks))} socketToken={socketToken} />
    </main>
  );
}
