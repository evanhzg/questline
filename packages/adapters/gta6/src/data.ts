// GTA 6 completion data at launch (PS5 and Xbox Series X|S, 2026-11-19), read from post-launch guides on
// 2026-12-08. Two lists: the in-game 100% Completion checklist (35 lines) and the 55 trophies.
// Wording is paraphrased; the numbers are the guides'. The game's own screens are the authority: a
// correction from Progress > Stats > 100% Completion or the trophy list overrides this file.

/** The checklist's three groups, in the game's order. */
export const GROUPS = {
  "story-tasks": "Story and Tasks",
  exploration: "Exploration and Activities",
  discovery: "Discovery",
} as const;
export type GroupId = keyof typeof GROUPS;

/** What a line counts: things, dollars (fenced value), or the story, which is done once. */
export type Unit = "count" | "dollars" | "story";

export type Line = {
  id: string;
  name: string;
  group: GroupId;
  unit: Unit;
  /** What the 100% checklist needs. */
  target: number;
  /** How many exist, when the guides give it. */
  total?: number;
  /** Share of the 100% figure, in points; the 35 add up to 100. */
  weight: number;
  /** 0.8 when every guide agrees; lower when one disagrees or leaves the total out. */
  confidence: number;
  /** What the total is made of, or what to check in game. */
  notes?: string[];
};

/** A line maker for one group: id, name, target, total (if known), weight, then anything else. */
const inGroup =
  (group: GroupId) =>
  (
    id: string,
    name: string,
    target: number,
    total: number | undefined,
    weight: number,
    extra: Partial<Pick<Line, "unit" | "confidence" | "notes">> = {},
  ): Line => ({
    id,
    name,
    group,
    unit: "count",
    target,
    ...(total === undefined ? {} : { total }),
    weight,
    confidence: 0.8,
    ...extra,
  });
const st = inGroup("story-tasks");
const ex = inGroup("exploration");
const di = inGroup("discovery");
const dollars = { unit: "dollars" as const };

/** The 100% Completion checklist, in the game's order. It opens in game once the story ends. */
export const LINES: Line[] = [
  st("story", "Story Completion", 1, undefined, 50, {
    unit: "story",
    notes: [
      "Guides disagree on the mission count (91 or 109); the line is done when the credits roll.",
    ],
  }),
  st("optional-tasks", "Optional Tasks", 100, undefined, 6, {
    notes: ["Over 200 exist; the guides give no exact total."],
  }),
  st("gang-operations", "Gang Operations", 39, 39, 3),
  st("bank-jobs", "Bank Jobs", 22, 22, 2),
  st("payday-loan-jobs", "Payday Loan Jobs", 7, 7, 2),
  st("smash-n-grabs", "Smash 'n' Grabs", 34, 35, 2, {
    confidence: 0.7,
    notes: ["One guide leaves the total of 35 out."],
  }),
  st("stick-ups", "Stick Ups", 50, 91, 2),
  st("narcotics-fenced", "Narcotics Fenced", 100_000, undefined, 2, dollars),
  st("jewelry-fenced", "Jewelry Fenced", 100_000, undefined, 2, dollars),
  st("marked-bills-fenced", "Marked Bills Fenced", 250_000, undefined, 2, dollars),
  st("vaults-hit", "Vaults Hit", 8, 8, 2),
  st("vehicles-fenced", "Vehicles Fenced", 200_000, undefined, 2, dollars),

  ex("kenton-sets", "Kenton Sets", 5, 7, 1),
  ex("card-sets", "Collectible Card Sets", 15, 18, 1, {
    notes: ["480 cards in 18 sets."],
  }),
  ex("waink-locations", "WAiNK Locations Scanned", 100, 108, 1, {
    confidence: 0.7,
    notes: [
      "31 landmarks, 35 curiosities, 23 sculptures, 4 Peewees billboards, 15 No Flusher tags.",
      "Some guides leave the total of 108 out.",
    ],
  }),
  ex("underwater-discoveries", "Underwater Discoveries", 33, 33, 1),
  ex("magazines-books-comics", "Magazines, Books and Comics", 30, 34, 1, {
    notes: ["27 magazines, books and comics, and 7 Book Swaps."],
  }),
  ex("meditation-spots", "Meditation Spots", 15, 18, 1, {
    notes: ["10 locations; most count once as Jason and once as Lucia."],
  }),
  ex("cocaine-flamingos", "Cocaine Flamingos Destroyed", 100, 125, 1, {
    notes: ["Only pink flamingos with a black and white beak count."],
  }),
  ex("unique-playlists", "Unique Playlists", 2, 2, 1),
  ex("discovered-styles", "Discovered Styles", 70, 79, 1, {
    notes: ["13 Jason and 15 Lucia style magazines, 17 tattoo magazines, 34 luxury watches."],
  }),
  ex("unique-races", "Unique Races Won", 30, 40, 1),
  ex("race-challenge-golds", "Race Challenge Gold Medals", 10, 13, 1),
  ex("shooting-range-golds", "Shooting Range Gold Medals", 42, 42, 1, {
    notes: ["18 at Griffin, 24 at Rodgers Ranch."],
  }),
  ex("video-games", "Video Games", 4, 4, 1, {
    notes: ["Starting each game is enough."],
  }),
  ex("pool-opponents", "Pool Opponents Defeated", 5, 7, 1),
  ex("mini-golf", "Mini Golf Locations Played", 2, 3, 1),
  ex("basketball-hoops", "Basketball Hoops", 90, 100, 1),
  ex("drone-time-trials", "Top Fun Drone Time Trials", 42, 42, 1, {
    notes: ["14 sites, 3 trials each."],
  }),
  ex("stunts", "Stunts", 300, 397, 1, {
    notes: ["130 stunt jumps, 202 under bridges, 40 knife flights, 25 BASE jumps."],
  }),
  ex("challenges", "Challenges", 70, 80, 1),
  ex("bret-target-decks", "Bret's Target Decks", 15, 15, 1),

  di("vehicles-discovered", "Vehicles Discovered", 200, 277, 1, {
    notes: ["Base models only; Standout Vehicles do not count."],
  }),
  di("weapons-discovered", "Weapons Discovered", 50, 66, 1, {
    notes: ["Standard issue: 53 guns, 9 melee, 4 explosives."],
  }),
  di("animals-discovered", "Animals Discovered", 100, 255, 1),
];

/** Where the checklist lives in game, and when it opens. */
export const CHECKLIST_SCREEN = {
  path: "Pause menu > Progress > Stats > 100% Completion",
  opens: "After the story; the game returns you to free roam before the finale",
};

/**
 * Lines give partial credit: each counts its weight times the share of its target reached. The guides
 * do not say; check against the in-game figure.
 */
export const PARTIAL_CREDIT = { assumed: true, confidence: 0.5 };

export const GRADES = ["platinum", "gold", "silver", "bronze"] as const;
export type Grade = (typeof GRADES)[number];

export type Trophy = {
  id: string;
  name: string;
  grade: Grade;
  /** Hidden in the trophy list until earned. */
  hidden: boolean;
  text: string;
  /** Story trophies: the chapter they fall in, 1 to 5. */
  chapter?: number;
  /** Only one character can earn it. */
  character?: "jason" | "lucia";
  /** It shares a checklist line's counter, with its own target. */
  counts?: { line: string; target: number };
  notes?: string[];
};

const t = (
  name: string,
  grade: Grade,
  hidden: boolean,
  text: string,
  extra: Partial<Pick<Trophy, "chapter" | "character" | "counts" | "notes">> = {},
): Trophy => ({ id: slug(name), name, grade, hidden, text, ...extra });

export const slug = (name: string) =>
  name
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

/** The 55 trophies, story first. Xbox has the same list as achievements (1,000 Gamerscore). */
export const TROPHIES: Trophy[] = [
  // Story, in order. None is missable.
  t("Just Like Paradise", "bronze", true, "Complete Gone Fishing, the first mission", {
    chapter: 1,
  }),
  t("Paradise Lost", "bronze", true, "Complete Chapter 1", { chapter: 1 }),
  t("T**s Ass Drug Money", "bronze", false, "Complete Chapter 2", {
    chapter: 2,
    notes: ["The source masks the name; check it in game."],
  }),
  t("Trust", "bronze", true, "Complete Breakfast Run", { chapter: 2 }),
  t("Vice City, Baby!", "bronze", true, "Complete Chapter 3", { chapter: 3 }),
  t("Break the Bank", "bronze", true, "Complete The Cartel Heist", { chapter: 3 }),
  t("Top Of The World, Ma", "bronze", true, "Complete Chapter 4", { chapter: 4 }),
  t("Family Matters", "bronze", true, "Complete Child's Play", { chapter: 4 }),
  t("DWNFALL", "bronze", true, "Complete Headliners", { chapter: 4 }),
  t("Hi-Jacked", "bronze", true, "Complete VCIA Takedown", { chapter: 4 }),
  t("Snow Storm", "bronze", true, "Complete Operation Savage Glory", { chapter: 5 }),
  t("You Gotta Know When to Get Off", "gold", true, "Complete the final mission, any ending", {
    chapter: 5,
  }),

  // Side content and characters.
  t("Positive Mental Attitude", "bronze", false, "Meditate at every spot, as Jason and as Lucia", {
    counts: { line: "meditation-spots", target: 18 },
    notes: ["The one-time Chapter 1 balcony meditation with Lucia may be needed; do it."],
  }),
  t("Strangers & Freaks", "silver", false, "Finish 8 Strangers and Freaks strands", {
    notes: [
      "Keep Kyle's plane intact on his first mission, and race Yago before The Cartel Heist.",
    ],
  }),
  t(
    "Let's Go Bowling",
    "bronze",
    true,
    "Take the 3 key valuables at Kingpin Bowling and lose the police",
  ),
  t("Baited My Tackle", "bronze", false, "Beat Cal in a fishing challenge"),
  t(
    "This Was No Boat Accident",
    "bronze",
    true,
    "Finish Kenton's dive sites, then Maritime Dispute",
    { counts: { line: "kenton-sets", target: 7 } },
  ),
  t("Personal Best", "bronze", true, "Max out Strength for Jason and Lucia"),
  t("Road to Rehabilitation", "bronze", true, "Finish Andy's five quests", {
    character: "lucia",
  }),
  t("The Lone Rider", "bronze", true, "Finish Billy's five jobs at the Thrillbilly Mud Club"),
  t("Supply & Demand", "bronze", true, "Deliver cars from Randy's Wish List until Delivery Day"),
  t(
    "Spin On This!",
    "bronze",
    true,
    "Destroy Tyrone's Kitty Litter labs, then finish Spin On This",
    {
      character: "jason",
    },
  ),
  t("Fair Game", "bronze", true, "Hunt a unique Snapmatic animal for Bret and hand it in", {
    character: "jason",
  }),

  // Activities.
  t("Cunning Stunts", "silver", false, "Complete 250 stunts", {
    counts: { line: "stunts", target: 250 },
  }),
  t("The Shootist", "silver", false, "Gold in all 42 shooting range challenges", {
    counts: { line: "shooting-range-golds", target: 42 },
  }),
  t("Top Fun", "bronze", false, "Win a Top Fun drone race at all 14 sites"),
  t("Earn Cash, Not Kudos", "bronze", false, "Win 20 different races", {
    counts: { line: "unique-races", target: 20 },
  }),
  t("Master of None", "bronze", false, "Try each of the 9 activity types once"),
  t("Stick Fiddler", "bronze", false, "Finish one of the four video games"),
  t("One Last Thing", "bronze", false, "Complete 50 challenges", {
    counts: { line: "challenges", target: 50 },
  }),

  // Completion and collectibles.
  t("A Long Road", "gold", false, "Reach 100% completion"),
  t("Don't Touch My Deck", "silver", false, "Complete any 3 collectible card sets", {
    counts: { line: "card-sets", target: 3 },
  }),
  t("You WAiNKer!", "silver", false, "Scan 100 WAiNK locations", {
    counts: { line: "waink-locations", target: 100 },
  }),
  t("Whip It Good", "bronze", false, "Discover 100 vehicles with WAiNK", {
    counts: { line: "vehicles-discovered", target: 100 },
  }),
  t("The Goodtime State", "bronze", false, "Clear all the fog from the map"),

  // Crime and money.
  t("Maximum Withdrawal", "silver", false, "Rob 5 bank vaults and escape", {
    counts: { line: "vaults-hit", target: 5 },
  }),
  t("A Classic Blitz Play", "bronze", false, "Rob an armored truck and escape"),
  t("Dime on the Dollar", "bronze", false, "Launder $250,000 in marked bills through fences", {
    counts: { line: "marked-bills-fenced", target: 250_000 },
  }),
  t("Treat Yo Self", "bronze", false, "Spend $100,000 in shops"),
  t("Little Boxes", "bronze", false, "Buy all 8 garages, after Daily Driver"),
  t("On the Spot", "bronze", false, "Register 10 vehicles in the Scooter Bros app"),
  t("Pest Control", "bronze", false, "Rob an illegal operation of each of the 9 gangs"),
  t("Hot Together", "bronze", false, "With your partner, reach 4 stars and escape the heat zone"),
  t(
    "Retail Therapy",
    "bronze",
    false,
    "With your partner, rob 3 shops in a row without losing the wanted level",
  ),
  t("Sneakthief", "bronze", false, "Rob a jewelry store without being seen"),
  t("Gunslinger", "bronze", false, "Take down 5 enemies in one use of Combat Focus"),
  t("Actions Speak Louder", "bronze", true, "Take 500 actions that change your Criminal Profile"),

  // One-off feats.
  t(
    "Catch Me If You Can",
    "bronze",
    true,
    "Steal a passenger jet at a VCIA boarding bridge and fly 1 km away",
  ),
  t(
    "Challenging Tank",
    "bronze",
    true,
    "Steal a Rhino at Mile Zero Air Station and shoot a few enemies",
  ),
  t(
    "Capital Offense",
    "bronze",
    true,
    "With the Key Cloner, drive the blue Banshee through a showroom window",
  ),
  t(
    "In The Beginning…",
    "bronze",
    true,
    "Buy and drink an Apple Martini at the Ocean View Rooftop Bar",
  ),
  t(
    "Bad Luck, I Guess",
    "bronze",
    true,
    "As Lucia alone, rob Little Cuba Payday Loans again and escape on foot",
    { character: "lucia" },
  ),
  t(
    "The Truth Is Out There",
    "bronze",
    true,
    "After 2 AM, trigger the UFO northwest of the Starlet Motel and help the woman to her car",
  ),
  t("Ten Pin", "bronze", true, "Kick 10 people off bikes within 60 seconds"),

  t("Vice Got a Price!", "platinum", false, "Earn every other trophy"),
];

/** The trophy that ends each chapter; the last one is the final mission. */
export const CHAPTER_ENDS: Record<number, string> = {
  1: "paradise-lost",
  2: "t-s-ass-drug-money",
  3: "vice-city-baby",
  4: "top-of-the-world-ma",
  5: "you-gotta-know-when-to-get-off",
};

/**
 * Named by a second post-launch source, with the same requirement; the other 50 have one source. Both
 * agree on the grade split: 1 platinum, 2 gold, 6 silver, 46 bronze.
 */
export const CROSS_CHECKED_TROPHIES = new Set([
  "a-long-road",
  "master-of-none",
  "earn-cash-not-kudos",
  "dont-touch-my-deck",
  "positive-mental-attitude",
]);

export const PLATFORMS = {
  /** Launch platforms. No PC version is announced, so the desktop agent cannot capture the game. */
  launch: ["ps5", "xbox-series"] as const,
  pc: false,
  /** The owner's platform (2026-12-08): screenshots come from the PS App or a USB export. */
  owner: "ps5" as const,
};

export const SOURCES = [
  {
    url: "https://conquestcapped.com/guides/gta-6/100-percent-completion/",
    read: "2026-12-08",
    what: "Checklist, breakdowns, full trophy list (updated 2026-12-03)",
  },
  {
    url: "https://vicetally.com/completion/gta-6-100-percent-completion/",
    read: "2026-12-08",
    what: "Checklist, weights (updated 2026-12-03)",
  },
  {
    url: "https://www.gtabites.com/guides/gta-6-100-percent-completion",
    read: "2026-12-08",
    what: "Checklist, weights, breakdowns (updated 2026-12-03)",
  },
  {
    url: "https://stealthygaming.com/gta-6-100-percent-checklist/",
    read: "2026-12-08",
    what: "Checklist, weights from GTABase (updated 2026-12-06)",
  },
  {
    url: "https://games.gg/grand-theft-auto-vi/guides/gta-6-complete-checklist/",
    read: "2026-12-08",
    what: "Checklist (updated 2026-11-28)",
  },
  {
    url: "https://www.redbull.com/us-en/gta-6-100-percent-checklist",
    read: "2026-12-08",
    what: "Checklist, shooting range split (2026-11-24)",
  },
  {
    url: "https://www.ggrecon.com/articles/gta-6-trophies-achievements-list-platinum/",
    read: "2026-12-08",
    what: "Trophy grade counts, 5 trophies cross-checked (2026-11-19)",
  },
];
