import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { notFound, withAccount } from "@/lib/api";
import { currentGamePack, packKeyFromUrl } from "@/lib/atmons-route";
import { MAX_FILE, maySendStructures, recordStructure, structureFromFile } from "@/lib/structures";

export const dynamic = "force-dynamic";

/**
 * A structure file for a library build (5.11, 5.17), from the owner: form fields `build` (its key) and `file`
 * (a structure block's .nbt). Kept until the runner's next look publishes it.
 */
export const POST = (req: Request) =>
  withAccount(async (accountId) => {
    const gameKey = packKeyFromUrl(req.url);
    if (!gameKey) return NextResponse.json({ error: "unknown pack" }, { status: 400 });
    if (!(await maySendStructures(db(), accountId)))
      return NextResponse.json({ error: "only the owner adds builds in 3D" }, { status: 403 });
    const pack = await currentGamePack(db(), gameKey);
    if (!pack) return notFound();
    let form: FormData;
    try {
      form = await req.formData();
    } catch {
      return NextResponse.json({ error: "send a form with build and file" }, { status: 400 });
    }
    const build = form.get("build");
    const file = form.get("file");
    if (typeof build !== "string" || !(file instanceof Blob))
      return NextResponse.json({ error: "send a form with build and file" }, { status: 400 });
    if (file.size > MAX_FILE)
      return NextResponse.json({ error: "the file is over 1 MB" }, { status: 413 });
    const read = structureFromFile(new Uint8Array(await file.arrayBuffer()));
    if ("error" in read) return NextResponse.json({ error: read.error }, { status: 400 });
    const name = file instanceof File ? file.name.slice(0, 120) : null;
    const r = await recordStructure(db(), accountId, pack.id, {
      build,
      source: "upload",
      label: name,
      raw: read.structure,
    });
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
    const s = read.structure;
    return NextResponse.json({ ok: true, blocks: s.blocks.length, size: s.size });
  });
