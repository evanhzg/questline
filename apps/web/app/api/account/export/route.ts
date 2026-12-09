import { db } from "@/lib/db";
import { withAccount } from "@/lib/api";
import { exportAccount } from "@/lib/account";

export const dynamic = "force-dynamic";

/** The whole account as one JSON download. */
export const GET = () =>
  withAccount(async (accountId) => {
    const data = await exportAccount(db(), accountId);
    const day = data.exportedAt.slice(0, 10);
    return new Response(JSON.stringify(data, null, 2), {
      headers: {
        "Content-Type": "application/json",
        "Content-Disposition": `attachment; filename="questline-export-${day}.json"`,
        "Cache-Control": "no-store",
      },
    });
  });
