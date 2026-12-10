import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { notFound, withAccount } from "@/lib/api";
import { currentGamePack } from "@/lib/atmons-route";
import { loadStructureView } from "@/lib/structures";

export const dynamic = "force-dynamic";

const KEY = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** A build's 3D model for the viewer (5.16), loaded when a walkthrough step opens it. Shared game data. */
export const GET = (_req: Request, { params }: { params: Promise<{ key: string }> }) =>
  withAccount(async () => {
    const { key } = await params;
    if (!KEY.test(key) || key.length > 60)
      return NextResponse.json({ error: "invalid input" }, { status: 400 });
    const pack = await currentGamePack(db());
    if (!pack) return notFound();
    const view = await loadStructureView(db(), pack.id, key);
    return view ? NextResponse.json({ packId: pack.id, view }) : notFound();
  });
