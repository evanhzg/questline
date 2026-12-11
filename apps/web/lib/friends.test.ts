import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asAccount, createDb, type Db } from "@questline/db";
import {
  blockFriend,
  createFriendLink,
  friendRows,
  loadFriends,
  redeemFriendLink,
  refreshCards,
  removeFriend,
  setShare,
  unblock,
} from "./friends";
import { deleteAccount } from "./account";

// Who sees what (7.7), through the app's restricted role and row-level security, as in production.
describe.skipIf(!process.env.DATABASE_URL)("friends against Postgres", () => {
  let db: Db;
  let admin: Db;
  const tag = `fr-${Date.now()}`;
  const ids = { ann: "", ben: "", cat: "", dan: "" };

  const pair = (x: string, y: string) => (x < y ? { aId: x, bId: y } : { aId: y, bId: x });
  const befriend = (x: string, y: string) =>
    admin.friendship.create({ data: { ...pair(x, y), via: "existing" } });
  /** The cards `who` can read, whoever wrote them. */
  const cardsSeenBy = (who: string) =>
    asAccount(db, who, (tx) => tx.shareCard.findMany({ orderBy: { scope: "asc" } }));

  beforeAll(async () => {
    db = createDb();
    admin = createDb(process.env.DATABASE_URL);
    for (const k of Object.keys(ids) as (keyof typeof ids)[])
      ids[k] = (
        await admin.account.create({
          data: { steamId: `${tag}-${k}`, displayName: `${k}-${tag}`, lastSeenAt: new Date() },
        })
      ).id;
    // Ann and Ben are friends, Ann and Cat are friends; Dan knows nobody.
    await befriend(ids.ann, ids.ben);
    await befriend(ids.ann, ids.cat);
  });
  afterAll(async () => {
    await admin.account.deleteMany({ where: { steamId: { startsWith: tag } } });
    await db.$disconnect();
    await admin.$disconnect();
  });

  it("shows each account its own friends' names, and nothing of anyone else", async () => {
    const ann = await asAccount(db, ids.ann, friendRows);
    expect(ann.map((r) => r.id).sort()).toEqual([ids.ben, ids.cat].sort());
    expect(await asAccount(db, ids.dan, friendRows)).toEqual([]);
    // Row-level security keeps every other column of a friend's account out of reach.
    expect(
      await asAccount(db, ids.ben, (tx) => tx.account.findUnique({ where: { id: ids.ann } })),
    ).toBeNull();
  });

  it("shares only with a friend, and a friend reads only the cards shared with them", async () => {
    await setShare(db, ids.ann, ids.ben, "game:mw4", true);
    await setShare(db, ids.ann, ids.cat, "availability", true);
    await expect(setShare(db, ids.ann, ids.dan, "game:mw4", true)).rejects.toThrow(
      "only share with a friend",
    );
    // Even straight to the table, the database refuses a share to a stranger.
    await expect(
      asAccount(db, ids.ann, (tx) =>
        tx.share.create({ data: { ownerId: ids.ann, friendId: ids.dan, scope: "game:gta6" } }),
      ),
    ).rejects.toThrow();

    expect((await cardsSeenBy(ids.ann)).map((c) => c.scope)).toEqual(["availability", "game:mw4"]);
    expect((await cardsSeenBy(ids.ben)).map((c) => c.scope)).toEqual(["game:mw4"]);
    expect((await cardsSeenBy(ids.cat)).map((c) => c.scope)).toEqual(["availability"]);
    expect(await cardsSeenBy(ids.dan)).toEqual([]);

    const ben = await loadFriends(db, ids.ben);
    const annCard = ben.friends.find((f) => f.id === ids.ann)!.theirCards;
    expect(annCard).toMatchObject([{ scope: "game:mw4", label: "COD MW4" }]);
    expect(annCard[0]!.data).toMatchObject({ gameKey: "mw4", unit: "Gold", n: 0 });
  });

  it("lets nobody write or change another account's cards or shares", async () => {
    await expect(
      asAccount(db, ids.ben, (tx) =>
        tx.shareCard.create({ data: { accountId: ids.ann, scope: "game:gta6", data: {} } }),
      ),
    ).rejects.toThrow();
    const { count } = await asAccount(db, ids.ben, (tx) =>
      tx.shareCard.updateMany({ where: { accountId: ids.ann }, data: { data: { n: 99 } } }),
    );
    expect(count).toBe(0);
    await expect(
      asAccount(db, ids.ben, (tx) =>
        tx.share.create({ data: { ownerId: ids.ann, friendId: ids.ben, scope: "game:gta6" } }),
      ),
    ).rejects.toThrow();
  });

  it("drops cards nobody is shown any more", async () => {
    await setShare(db, ids.ann, ids.cat, "availability", false);
    expect((await cardsSeenBy(ids.ann)).map((c) => c.scope)).toEqual(["game:mw4"]);
    expect(await cardsSeenBy(ids.cat)).toEqual([]);
  });

  it("makes friends with a link: one use, never your own", async () => {
    const { code } = await createFriendLink(db, ids.dan);
    await expect(redeemFriendLink(db, ids.dan, code)).rejects.toThrow("your own");
    expect(await redeemFriendLink(db, ids.ben, code)).toBe(ids.dan);
    await expect(redeemFriendLink(db, ids.cat, code)).rejects.toThrow("used already");
    expect((await asAccount(db, ids.dan, friendRows)).map((r) => r.id)).toEqual([ids.ben]);
    await expect(redeemFriendLink(db, ids.cat, "not-a-real-code-at-all")).rejects.toThrow();
  });

  it("hides when you were on, if you turn it off", async () => {
    const seen = async () =>
      (await asAccount(db, ids.ben, friendRows)).find((r) => r.id === ids.ann)!.lastSeenAt;
    expect(await seen()).not.toBeNull();
    await admin.account.update({ where: { id: ids.ann }, data: { prefs: { showOnline: false } } });
    expect(await seen()).toBeNull();
    expect((await loadFriends(db, ids.ben)).friends.find((f) => f.id === ids.ann)!.online).toBe(
      false,
    );
  });

  it("ends sharing both ways when a friend is removed", async () => {
    await setShare(db, ids.ben, ids.ann, "game:gta6", true);
    expect(await removeFriend(db, ids.ann, ids.ben)).toBe(true);
    expect((await cardsSeenBy(ids.ben)).filter((c) => c.accountId === ids.ann)).toEqual([]);
    expect((await cardsSeenBy(ids.ann)).filter((c) => c.accountId === ids.ben)).toEqual([]);
    expect(
      await admin.share.count({ where: { OR: [{ ownerId: ids.ann }, { ownerId: ids.ben }] } }),
    ).toBe(0);
    // Ann shares nothing now: her last card went with the friendship.
    expect(await admin.shareCard.count({ where: { accountId: ids.ann } })).toBe(0);
    await refreshCards(db, ids.ben);
    expect(await admin.shareCard.count({ where: { accountId: ids.ben } })).toBe(0);
  });

  it("blocks: the other no longer sees you, cannot lift it, and no link joins you again", async () => {
    await setShare(db, ids.cat, ids.ann, "game:mw4", true);
    expect(await blockFriend(db, ids.ann, ids.cat)).toBe(true);
    expect(await asAccount(db, ids.cat, friendRows)).toEqual([]);
    expect((await loadFriends(db, ids.ann)).blocked).toEqual([{ id: ids.cat, name: `cat-${tag}` }]);
    expect(await admin.share.count({ where: { ownerId: ids.cat } })).toBe(0);
    // Cat cannot undo it, by the app or straight to the table.
    expect(await unblock(db, ids.cat, ids.ann)).toBe(false);
    const { count } = await asAccount(db, ids.cat, (tx) =>
      tx.friendship.deleteMany({ where: pair(ids.ann, ids.cat) }),
    );
    expect(count).toBe(0);
    const { code } = await createFriendLink(db, ids.ann);
    await expect(redeemFriendLink(db, ids.cat, code)).rejects.toThrow("cannot become friends");
    // Ann lifts it; a new link makes them friends again.
    expect(await unblock(db, ids.ann, ids.cat)).toBe(true);
    expect(await redeemFriendLink(db, ids.cat, code)).toBe(ids.ann);
  });

  it("takes friendships, links and cards with a deleted account", async () => {
    await setShare(db, ids.dan, ids.ben, "game:gta6", true);
    await createFriendLink(db, ids.dan);
    expect(await deleteAccount(db, ids.dan, `dan-${tag}`)).toBe(true);
    expect(
      await admin.friendship.count({ where: { OR: [{ aId: ids.dan }, { bId: ids.dan }] } }),
    ).toBe(0);
    expect(await admin.friendLink.count({ where: { issuerId: ids.dan } })).toBe(0);
    expect(await admin.shareCard.count({ where: { accountId: ids.dan } })).toBe(0);
  });
});
