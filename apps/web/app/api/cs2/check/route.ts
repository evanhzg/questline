import { NextResponse } from "next/server";
import { withAccount } from "@/lib/api";
import { steamIdOf } from "@/lib/cs2/account";
import { checkAccount, envSources, loadCs2 } from "@/lib/cs2/ingest";
import { db } from "@/lib/db";
import { publish } from "@/lib/realtime";

export const dynamic = "force-dynamic";

/** Looks for new matches now instead of at the next check (6.1). Once a minute at most. */
export const POST = () =>
  withAccount(async (accountId) => {
    const src = envSources();
    if (!src.faceitKey && !src.steamKey)
      return NextResponse.json(
        { error: "Match reading is not set up on this server yet." },
        { status: 503 },
      );
    const view = await loadCs2(db(), accountId, src, 1);
    if (view.checkedAt && Date.now() - Date.parse(view.checkedAt) < 60_000)
      return NextResponse.json({ error: "Checked less than a minute ago." }, { status: 429 });
    const r = await checkAccount(db(), accountId, await steamIdOf(db(), accountId), src);
    if (r.added) publish(accountId, "cs2.changed", { added: r.added });
    return NextResponse.json({ ...(await loadCs2(db(), accountId, src)), added: r.added });
  });
