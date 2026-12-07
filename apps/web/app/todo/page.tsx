import { redirect } from "next/navigation";
import { signSession } from "@questline/auth";
import { asAccount } from "@questline/db";
import { db } from "@/lib/db";
import { Mast } from "@/components/Mast";
import { env } from "@/lib/env";
import { currentAccountId } from "@/lib/session";
import { pendingProposals } from "@/lib/proposals";
import { listTasks } from "@/lib/tasks";
import { TodoTable } from "@/components/TodoTable";
import { AiBudget } from "@/components/AiBudget";

export const dynamic = "force-dynamic";

export default async function Todo() {
  const accountId = await currentAccountId();
  if (!accountId) redirect("/login");
  const [account, tasks, proposals] = await Promise.all([
    asAccount(db(), accountId, (tx) =>
      tx.account.findUniqueOrThrow({ where: { id: accountId }, select: { displayName: true } }),
    ),
    listTasks(db(), accountId),
    pendingProposals(db(), accountId),
  ]);
  // A short-lived token for the live-update socket; the session cookie itself stays httpOnly.
  const socketToken = signSession(accountId, env("SESSION_SECRET"), 3600);
  return (
    <>
      <Mast current="tasks" name={account.displayName}>
        <AiBudget socketToken={socketToken} />
      </Mast>
      <main className="page wide">
        <TodoTable
          initial={JSON.parse(JSON.stringify(tasks))}
          proposals={JSON.parse(JSON.stringify(proposals))}
          socketToken={socketToken}
        />
        <p className="foot">Questline {process.env.QUESTLINE_RELEASE}</p>
      </main>
    </>
  );
}
