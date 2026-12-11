import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type Db } from "@questline/db";
import { setShare } from "./friends";
import {
  checkHandle,
  cleanName,
  parseSteamProfile,
  profileView,
  rename,
  steamAvatar,
  syncSteamProfile,
} from "./profile";

const XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<profile>
	<steamID64>76561197960287930</steamID64>
	<steamID><![CDATA[Rabscuttle]]></steamID>
	<privacyState>friendsonly</privacyState>
	<avatarIcon><![CDATA[https://avatars.fastly.steamstatic.com/c5d5_icon.jpg]]></avatarIcon>
	<avatarFull><![CDATA[https://avatars.fastly.steamstatic.com/c5d5_full.jpg]]></avatarFull>
</profile>`;

describe("Steam profile", () => {
  it("reads the name and full picture", () => {
    expect(parseSteamProfile(XML)).toEqual({
      name: "Rabscuttle",
      avatarUrl: "https://avatars.fastly.steamstatic.com/c5d5_full.jpg",
    });
  });

  it("takes a picture only from Steam's own hosts over https", () => {
    expect(steamAvatar("https://avatars.steamstatic.com/a.jpg")).toBeTruthy();
    expect(steamAvatar("http://avatars.steamstatic.com/a.jpg")).toBeNull();
    expect(steamAvatar("https://steamstatic.com.evil.test/a.jpg")).toBeNull();
    expect(steamAvatar("javascript:alert(1)")).toBeNull();
    expect(parseSteamProfile("<profile><error>gone</error></profile>")).toEqual({
      name: null,
      avatarUrl: null,
    });
  });
});

describe("names and handles", () => {
  it("cleans a display name", () => {
    expect(cleanName("  Ben\u0000   Carter \n")).toBe("Ben Carter");
    expect(cleanName("x".repeat(50))).toHaveLength(32);
  });

  it("checks a handle", () => {
    expect(checkHandle("@Evan_92")).toBe("evan_92");
    expect(() => checkHandle("ab")).toThrow("3 to 20");
    expect(() => checkHandle("evan-92")).toThrow("3 to 20");
    expect(() => checkHandle("admin")).toThrow("reserved");
  });
});

// Through the app's restricted role, as in production.
describe.skipIf(!process.env.DATABASE_URL)("profiles against Postgres", () => {
  let db: Db;
  let admin: Db;
  const tag = `pf${Date.now().toString(36)}`;
  const ids = { ann: "", ben: "", dan: "" };
  const steam = { ann: "76561190000000001" };

  beforeAll(async () => {
    db = createDb();
    admin = createDb(process.env.DATABASE_URL);
    for (const k of Object.keys(ids) as (keyof typeof ids)[])
      ids[k] = (
        await admin.account.create({
          data: { steamId: `${tag}-${k}`, displayName: `Player ${k}`, handle: `${tag}_${k}` },
        })
      ).id;
    const [aId, bId] = [ids.ann, ids.ben].sort();
    await admin.friendship.create({ data: { aId: aId!, bId: bId!, via: "existing" } });
  });
  afterAll(async () => {
    await admin.share.deleteMany({ where: { owner: { steamId: { startsWith: tag } } } });
    await admin.account.deleteMany({ where: { steamId: { startsWith: tag } } });
    await db.$disconnect();
    await admin.$disconnect();
  });

  it("follows the Steam name until you type your own", async () => {
    const fake = async () => new Response(XML);
    expect(await syncSteamProfile(db, ids.ann, steam.ann, fake)).toBe(true);
    const a = await admin.account.findUniqueOrThrow({ where: { id: ids.ann } });
    expect(a).toMatchObject({ displayName: "Rabscuttle", steamName: "Rabscuttle" });
    expect(a.avatarUrl).toContain("steamstatic.com");

    await rename(db, ids.ann, { displayName: "Annie" });
    await syncSteamProfile(db, ids.ann, steam.ann, fake);
    expect((await admin.account.findUniqueOrThrow({ where: { id: ids.ann } })).displayName).toBe(
      "Annie",
    );
    await rename(db, ids.ann, { useSteamName: true });
    expect((await admin.account.findUniqueOrThrow({ where: { id: ids.ann } })).displayName).toBe(
      "Rabscuttle",
    );
    // Steam down: nothing changes, nothing throws.
    expect(
      await syncSteamProfile(db, ids.ann, steam.ann, async () => new Response("", { status: 503 })),
    ).toBe(false);
  });

  it("gives each handle to one account", async () => {
    await rename(db, ids.ann, { handle: `${tag}_annie` });
    await expect(rename(db, ids.ben, { handle: `${tag}_annie` })).rejects.toThrow("taken");
    expect((await admin.account.findUniqueOrThrow({ where: { id: ids.ben } })).handle).toBe(
      `${tag}_ben`,
    );
  });

  it("shows a profile to every member, and shares to friends only", async () => {
    await setShare(db, ids.ann, ids.ben, "game:gta6", true);

    const mine = await profileView(db, ids.ann, `${tag}_annie`);
    expect(mine?.kind).toBe("mine");
    if (mine?.kind === "mine")
      expect(mine.previews).toMatchObject([{ id: ids.ben, cards: [{ scope: "game:gta6" }] }]);

    const seen = await profileView(db, ids.ben, `${tag}_ANNIE`);
    expect(seen).toMatchObject({
      kind: "friend",
      friend: { displayName: "Rabscuttle", handle: `${tag}_annie` },
      cards: [{ scope: "game:gta6" }],
    });
    // Any member sees the name, handle and picture, never the shares.
    const other = await profileView(db, ids.dan, `${tag}_annie`);
    expect(other).toMatchObject({
      kind: "member",
      member: { displayName: "Rabscuttle", handle: `${tag}_annie` },
    });
    expect(JSON.stringify(other)).not.toContain("gta6");
    expect(await profileView(db, ids.dan, `${tag}_nobody`)).toBeNull();
    // A block hides it, both ways.
    const [aId, bId] = [ids.ann, ids.dan].sort();
    await admin.friendship.create({
      data: { aId: aId!, bId: bId!, via: "existing", status: "blocked", blockedBy: ids.ann },
    });
    expect(await profileView(db, ids.dan, `${tag}_annie`)).toBeNull();
    expect(await profileView(db, ids.ann, `${tag}_dan`)).toBeNull();
  });
});
