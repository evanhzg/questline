import { blockTexture } from "@questline/minecraft/structures-store";
import { db } from "@/lib/db";
import { notFound, withAccount } from "@/lib/api";

export const dynamic = "force-dynamic";

const PATH = /^[a-z0-9_.-]+:[a-z0-9_./-]+$/;

/**
 * A block texture for the builds in 3D (5.11): `?pack=<id>&t=<namespace:path>`, as the pack's jars hold
 * it. For signed-in accounts only; the pack id in the address lets the browser keep it.
 */
export const GET = (req: Request) =>
  withAccount(async () => {
    const url = new URL(req.url);
    const pack = url.searchParams.get("pack") ?? "";
    const t = url.searchParams.get("t") ?? "";
    if (!pack || pack.length > 40 || !PATH.test(t) || t.length > 200) return notFound();
    const png = await blockTexture(db(), pack, t);
    if (!png) return notFound();
    return new Response(Buffer.from(png), {
      headers: {
        "content-type": "image/png",
        "cache-control": "private, max-age=604800, immutable",
        "x-content-type-options": "nosniff",
      },
    });
  });
