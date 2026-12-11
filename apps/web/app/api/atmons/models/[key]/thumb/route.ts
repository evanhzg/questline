import { NextResponse } from "next/server";
import { loadStructure } from "@questline/minecraft/structures-store";
import { db } from "@/lib/db";
import { notFound, withAccount } from "@/lib/api";
import { currentGamePack, packKeyFromUrl } from "@/lib/atmons-route";
import { structureThumb } from "@/lib/structure-thumb";

export const dynamic = "force-dynamic";

const KEY = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * A build's picture for the gallery and the walkthrough (5.17.1): its 3D model as an isometric SVG,
 * drawn here from the shared model. Kept by the browser until the model changes.
 */
export const GET = (req: Request, { params }: { params: Promise<{ key: string }> }) =>
  withAccount(async () => {
    const { key } = await params;
    if (!KEY.test(key) || key.length > 60)
      return NextResponse.json({ error: "invalid input" }, { status: 400 });
    const gameKey = packKeyFromUrl(req.url);
    if (!gameKey) return NextResponse.json({ error: "unknown pack" }, { status: 400 });
    const pack = await currentGamePack(db(), gameKey);
    if (!pack) return notFound();
    const stored = await loadStructure(db(), pack.id, key);
    if (!stored) return notFound();
    const etag = `"${pack.id}-${key}-${stored.updatedAt.getTime()}"`;
    const headers = {
      "Cache-Control": "private, max-age=3600",
      ETag: etag,
      // Drawn here, never from what a user sent: still, nothing in it may run.
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'",
      "X-Content-Type-Options": "nosniff",
    };
    if (req.headers.get("if-none-match") === etag)
      return new Response(null, { status: 304, headers });
    const { svg } = structureThumb(stored.structure);
    return new Response(svg, { headers: { ...headers, "Content-Type": "image/svg+xml" } });
  });
