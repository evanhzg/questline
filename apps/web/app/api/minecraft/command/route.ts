import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { notFound, parseBody, unauthorized } from "@/lib/api";
import { publish } from "@/lib/realtime";
import { minecraftDevice } from "@/lib/minecraft";
import { linkedAccount } from "@/lib/mclink";
import { commandInput, markStep, nextStep, queueAsk, whereItem } from "@/lib/mcquest";

export const dynamic = "force-dynamic";

const notLinked = () => NextResponse.json({ error: "not linked" }, { status: 403 });
const noPack = () => NextResponse.json({ error: "no quest book" }, { status: 404 });

/** `/ql next | done | skip | where | ask` for a linked player, from the server's token. */
export async function POST(req: Request) {
  const device = await minecraftDevice(db(), req.headers.get("authorization"), [
    "MINECRAFT_SERVER",
  ]);
  if (!device) return unauthorized();
  const body = await parseBody(req, commandInput);
  if ("error" in body) return body.error;
  const input = body.data;
  const accountId = await linkedAccount(db(), device.id, input.player);
  if (!accountId) return notLinked();

  switch (input.command) {
    case "next": {
      const r = await nextStep(db(), accountId, undefined, input.lang);
      return r ? NextResponse.json(r) : noPack();
    }
    case "done":
    case "skip": {
      const r = await markStep(db(), accountId, input.command, input.quest, undefined, input.lang);
      if (!r) return noPack();
      if (r.nodeId) publish(accountId, "progress.changed", { nodeId: r.nodeId });
      const { nodeId: _n, ...answer } = r;
      return NextResponse.json(answer);
    }
    case "where": {
      const r = await whereItem(db(), accountId, input.item, undefined, input.lang);
      return r ? NextResponse.json(r) : noPack();
    }
    case "ask": {
      const next = await nextStep(db(), accountId, undefined, input.lang);
      const run = await queueAsk(db(), accountId, input.question, input.lang, next?.step ?? null);
      if (!run) return NextResponse.json({ error: "too many questions" }, { status: 429 });
      return NextResponse.json({ run }, { status: 202 });
    }
  }
  return notFound();
}
