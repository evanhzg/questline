import { redirect } from "next/navigation";
import { signSession } from "@questline/auth";
import { asAccount } from "@questline/db";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { currentAccountId } from "@/lib/session";
import { camoState, packLoaded } from "@/lib/camos";
import { pendingReadings } from "@/lib/readings";
import { CamoGrid } from "@/components/CamoGrid";
import { Mast } from "@/components/Mast";

export const dynamic = "force-dynamic";

export default async function Camos() {
  const accountId = await currentAccountId();
  if (!accountId) redirect("/login");
  const [account, loaded, camos, readings] = await Promise.all([
    asAccount(db(), accountId, (tx) =>
      tx.account.findUniqueOrThrow({ where: { id: accountId }, select: { displayName: true } }),
    ),
    packLoaded(db()),
    camoState(db(), accountId),
    pendingReadings(db(), accountId),
  ]);
  // A short-lived token for the live-update socket; the session cookie itself stays httpOnly.
  const socketToken = signSession(accountId, env("SESSION_SECRET"), 3600);
  return (
    <>
      <Mast current="camos" name={account.displayName} />
      <main className="page camos">
        <h1>MW4 camos</h1>
        {loaded ? (
          <CamoGrid initial={camos} readings={readings} socketToken={socketToken} />
        ) : (
          <p className="summary">The camo pack is not loaded on this server yet.</p>
        )}
        <p className="foot">Questline {process.env.QUESTLINE_RELEASE}</p>
      </main>
    </>
  );
}
