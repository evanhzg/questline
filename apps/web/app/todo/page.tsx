import { appliedLines } from "@questline/planner/autonomy";
import { db } from "@/lib/db";
import { signedIn } from "@/lib/page";
import { pendingProposals } from "@/lib/proposals";
import { listTasks } from "@/lib/tasks";
import { Shell } from "@/components/Shell";
import { TodoTable } from "@/components/TodoTable";

export const dynamic = "force-dynamic";

export default async function Todo() {
  const { accountId, socketToken } = await signedIn();
  const [tasks, proposals, applied] = await Promise.all([
    listTasks(db(), accountId),
    pendingProposals(db(), accountId),
    appliedLines(db(), accountId),
  ]);
  return (
    <Shell accountId={accountId} socketToken={socketToken}>
      <TodoTable
        initial={JSON.parse(JSON.stringify(tasks))}
        proposals={JSON.parse(JSON.stringify(proposals))}
        applied={applied}
        socketToken={socketToken}
      />
    </Shell>
  );
}
