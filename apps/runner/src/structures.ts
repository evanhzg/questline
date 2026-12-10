// Builds in 3D (5.11), driven by the runner: the owner's structures (a file uploaded on /atmons/builds,
// or a capture from Questline Link) wait on the owner's account; the runner checks each one again and
// writes it as the build's shared structure. No AI: it runs on every look.
//
// Two connections, as for the builds: `db` (the app role) reads the uploads; `packDb` owns the shared tables.
import { asAccount, type Db } from "@questline/db";
import { checkStructure } from "@questline/minecraft";
import { publishStructure, type StructureSource } from "@questline/minecraft/structures-store";

/** At most this many uploads a look; the rest wait for the next one. */
const PER_LOOK = 20;

export async function structuresTick(
  db: Db,
  packDb: Db,
  accountId: string,
  log: (msg: string) => void = () => {},
): Promise<{ published: number; rejected: number }> {
  const rows = await asAccount(db, accountId, (tx) =>
    tx.structureUpload.findMany({
      where: { accountId, status: "pending" },
      orderBy: { createdAt: "asc" },
      take: PER_LOOK,
    }),
  );
  let published = 0;
  let rejected = 0;
  for (const r of rows) {
    const build = await packDb.packBuild.findUnique({
      where: { packId_key: { packId: r.packId, key: r.buildKey } },
      select: { key: true },
    });
    const checked = checkStructure(r.content);
    const note = !build
      ? "the build is not in the library any more"
      : "error" in checked
        ? checked.error
        : null;
    if (note || "error" in checked) {
      await asAccount(db, accountId, (tx) =>
        tx.structureUpload.update({
          where: { id: r.id },
          data: { status: "rejected", note: note ?? "not a structure", content: {} },
        }),
      );
      log(`structure for ${r.buildKey} turned down: ${note}`);
      rejected++;
      continue;
    }
    await publishStructure(
      packDb,
      r.packId,
      r.buildKey,
      checked.structure,
      r.source as StructureSource,
    );
    await asAccount(db, accountId, async (tx) => {
      await tx.structureUpload.update({
        where: { id: r.id },
        data: { status: "published", publishedAt: new Date(), content: {} },
      });
      // Older uploads for the same build are replaced by this one.
      await tx.structureUpload.deleteMany({
        where: {
          accountId,
          packId: r.packId,
          buildKey: r.buildKey,
          id: { not: r.id },
          status: { not: "pending" },
        },
      });
    });
    log(
      `structure for ${r.buildKey} published (${r.source}, ` +
        `${checked.structure.blocks.length} blocks, ${checked.structure.size.join("×")})`,
    );
    published++;
  }
  return { published, rejected };
}
