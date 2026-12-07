/* eslint-disable @next/next/no-img-element */
import { redirect } from "next/navigation";
import { signSession } from "@questline/auth";
import { asAccount } from "@questline/db";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { currentAccountId } from "@/lib/session";
import { listTasks } from "@/lib/tasks";
import { TodoTable } from "@/components/TodoTable";
import { ThemeToggle } from "@/components/ThemeToggle";
import { AiBudget } from "@/components/AiBudget";
import { MastNav } from "@/components/MastNav";

export const dynamic = "force-dynamic";

export default async function Todo() {
  const accountId = await currentAccountId();
  if (!accountId) redirect("/login");
  const [account, tasks] = await Promise.all([
    asAccount(db(), accountId, (tx) =>
      tx.account.findUniqueOrThrow({ where: { id: accountId }, select: { displayName: true } }),
    ),
    listTasks(db(), accountId),
  ]);
  // A short-lived token for the live-update socket; the session cookie itself stays httpOnly.
  const socketToken = signSession(accountId, env("SESSION_SECRET"), 3600);
  return (
    <>
      <header className="mast">
        <div className="mast-in">
          <span className="seal" role="img" aria-label="Questline" />
          <span className="name">Questline</span>
          <MastNav current="tasks" />
          <AiBudget socketToken={socketToken} />
          <span className="who">{account.displayName}</span>
          <ThemeToggle />
          <form action="/api/auth/logout" method="post">
            <button className="quiet">Sign out</button>
          </form>
        </div>
      </header>
      <main className="page wide">
        <TodoTable initial={JSON.parse(JSON.stringify(tasks))} socketToken={socketToken} />
        <p className="foot">Questline {process.env.QUESTLINE_RELEASE}</p>
      </main>
    </>
  );
}
