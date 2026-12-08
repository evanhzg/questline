// A player's GTA 6 state. A checklist line's progress is the `counter` of its Progress row (a line
// marked done counts at least its target); a trophy marked by hand is a row in state "done". The
// 100% figure and the other trophies follow from the pack's rules.
import { asAccount, type Db } from "@questline/db";
import { LINES, PACK_VERSION, ref } from "@questline/gta6";

const inPack = { pack: { gameKey: "gta6", version: PACK_VERSION } };
const LINE_REF = ref.line("");
const TROPHY_REF = ref.trophy("");
const targets = new Map(LINES.map((l) => [l.id, l.target]));

export const gta6State = (db: Db, accountId: string) =>
  asAccount(db, accountId, async (tx) => {
    const rows = await tx.progress.findMany({
      where: { accountId, node: inPack },
      select: { state: true, counter: true, node: { select: { packRef: true } } },
    });
    const counters: Record<string, number> = {};
    const trophies: string[] = [];
    for (const { state, counter, node } of rows) {
      const done = state === "done";
      if (node.packRef.startsWith(LINE_REF)) {
        const id = node.packRef.slice(LINE_REF.length);
        const have = done ? Math.max(counter, targets.get(id) ?? 0) : counter;
        if (have > 0) counters[id] = have;
      } else if (done && node.packRef.startsWith(TROPHY_REF)) {
        trophies.push(node.packRef.slice(TROPHY_REF.length));
      }
    }
    return { counters, trophies };
  });
