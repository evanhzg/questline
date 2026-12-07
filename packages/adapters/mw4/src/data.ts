// MW4 camo data at launch, read from CODMunity's tracker and weapon pages on 2026-12-07.
// Challenge wording is paraphrased; the numbers are the pages'. The in-game Career and Gunsmith screens
// are the authority: a correction from them overrides this file.

export const MODES = ["mp", "dmz", "wz"] as const;
export type Mode = (typeof MODES)[number];
/** One challenge, with its text in each mode. Any one mode completes it. */
export type Challenge = Record<Mode, string>;

export const CLASSES = {
  "assault-rifle": "Assault rifles",
  smg: "SMGs",
  sniper: "Sniper rifles",
  shotgun: "Shotguns",
  lmg: "LMGs",
  "marksman-rifle": "Marksman rifles",
  pistol: "Pistols",
  launcher: "Launchers",
  melee: "Melee",
} as const;
export type ClassId = keyof typeof CLASSES;

export type Special = { name: string } & Challenge;
export type Completionist = { gold: Challenge; platinum: Challenge; harmonicBreak: Challenge };

export type Weapon = {
  id: string;
  name: string;
  class: ClassId;
  /** Weapon levels for Military camos 1 to 8. */
  military: number[];
  special: Special[];
  /** Where it was read; verbatim is false when the values came from a page summary, not its text. */
  source: { url: string; verbatim: boolean };
  /** A completionist challenge that differs from its class's. */
  overrides?: Partial<Completionist>;
  notes?: string[];
};

/** "20 longshot kills" in each mode. */
const n = (what: string, mp: number, dmz: number, wz: number): Challenge => ({
  mp: `${mp} ${what}`,
  dmz: `${dmz} ${what}`,
  wz: `${wz} ${what}`,
});
/** "2 kills without reloading, 10 times" in each mode. */
const x = (what: string, mp: number, dmz: number, wz: number): Challenge => ({
  mp: `${what}, ${mp} times`,
  dmz: `${what}, ${dmz} times`,
  wz: `${what}, ${wz} times`,
});
const s = (name: string, c: Challenge): Special => ({ name, ...c });

const gold: Challenge = {
  mp: "15 kills in a single match",
  dmz: "100 kills in a single match",
  wz: "8 kills in a single match",
};
const noDeath = (mp: number, dmz: number, wz: number): Challenge => ({
  mp: `3 kills without dying, ${mp} times`,
  dmz: `3 kills without taking damage, ${dmz} times`,
  wz: `3 kills without dying, ${wz} times`,
});
const within10 = (mp: number, dmz: number, wz: number): Challenge => ({
  mp: `${mp} double kills`,
  dmz: `${dmz} double kills`,
  wz: `2 kills within 10 seconds, ${wz} times`,
});

/** Gold, Platinum and Harmonic Break, the same for every weapon of a class unless a weapon overrides them. */
export const COMPLETIONIST: Record<ClassId, Completionist> = {
  "assault-rifle": {
    gold,
    platinum: n("headshots", 50, 100, 25),
    harmonicBreak: within10(25, 50, 15),
  },
  smg: {
    gold,
    platinum: n("kills from behind", 25, 75, 15),
    harmonicBreak: n("hipfire kills", 50, 100, 25),
  },
  sniper: {
    gold,
    platinum: n("kills while prone", 75, 150, 35),
    harmonicBreak: n("one-shot kills", 75, 150, 35),
  },
  shotgun: {
    gold,
    platinum: n("hipfire kills", 50, 125, 25),
    harmonicBreak: x("2 kills without reloading", 25, 50, 15),
  },
  lmg: {
    gold,
    platinum: noDeath(15, 50, 10),
    harmonicBreak: x("2 kills without releasing the trigger", 25, 75, 15),
  },
  "marksman-rifle": {
    gold,
    platinum: n("kills while prone", 75, 150, 35),
    harmonicBreak: {
      mp: "75 one-shot kills",
      dmz: "150 one-shot kills",
      wz: "45 kills without taking damage from the target",
    },
  },
  pistol: {
    gold,
    platinum: n("kills from behind", 20, 75, 10),
    harmonicBreak: n("hipfire kills", 40, 100, 20),
  },
  launcher: {
    gold: { ...gold, dmz: "50 kills in a single match" },
    platinum: x("2 kills without taking damage", 15, 50, 8),
    harmonicBreak: x("10 kills in a match", 7, 15, 5),
  },
  melee: {
    gold,
    platinum: noDeath(15, 50, 10),
    harmonicBreak: n("kills from behind", 25, 75, 15),
  },
};

const page = (slug: string, verbatim = true) => ({
  url: `https://codmunity.gg/weapon/mw4/${slug}`,
  verbatim,
});
const tracker = { url: "https://codmunity.gg/camo-tracker/mw4", verbatim: true };
/** Launchers and melee weapons share one ladder of levels. */
const shortLadder = [6, 11, 16, 21, 26, 31, 36, 41];

export const WEAPONS: Weapon[] = [
  // Assault rifles
  {
    id: "axion",
    name: "Axion",
    class: "assault-rifle",
    military: [10, 19, 26, 34, 41, 48, 55, 62],
    special: [
      s("Splinter Rock", n("longshot kills", 20, 75, 10)),
      s("Sunset Tropic", n("kills with the Miri 40mm grenade launcher", 25, 75, 10)),
      s("Cyan", x("2 kills without reloading", 25, 50, 15)),
    ],
    source: page("axion", false),
  },
  {
    id: "hyeon-burst",
    name: "Hyeon Burst",
    class: "assault-rifle",
    military: [10, 17, 26, 32, 40, 49, 55, 62],
    special: [
      s("Ponderosa", x("2 kills without reloading", 10, 30, 5)),
      s("Kitty Kaos", n("kills with a silencer", 100, 250, 45)),
      s("Red Rain", n("longshot kills", 20, 75, 10)),
    ],
    source: page("hyeon-burst"),
  },
  {
    id: "cronen-osprey",
    name: "Cronen Osprey",
    class: "assault-rifle",
    military: [9, 13, 16, 20, 23, 26, 29, 33],
    special: [
      s("In the Weeds", n("hipfire kills", 20, 75, 10)),
      s("Dark Ichor", n("kills while aiming down sights", 50, 125, 30)),
      s("Chained", x("2 kills without reloading", 25, 100, 20)),
    ],
    source: page("cronen-osprey"),
    notes: [
      'Chained in DMZ reads "0 Kills without Reloading 100 times" on the page; taken as 2 kills.',
    ],
  },
  {
    id: "m4",
    name: "M4",
    class: "assault-rifle",
    military: [10, 18, 26, 35, 39, 44, 51, 59],
    special: [
      s("Myriad", n("point-blank kills", 20, 75, 10)),
      s("Night Ops", n("mounted kills", 20, 75, 10)),
      s("Green", n("kills from behind", 25, 100, 15)),
    ],
    source: page("m4"),
  },
  {
    id: "kastov-762",
    name: "Kastov 762",
    class: "assault-rifle",
    military: [10, 19, 27, 37, 45, 54, 61, 67],
    special: [
      s("Samnim", {
        mp: "3 kills without dying, 10 times",
        dmz: "5 kills without taking damage, 25 times",
        wz: "3 kills without dying, 5 times",
      }),
      s("Yellow", n("hipfire kills", 30, 100, 15)),
      s("Raster Aux", n("longshot kills", 20, 75, 10)),
    ],
    source: page("kastov-762"),
  },
  {
    id: "patriot-xmr",
    name: "Patriot XMR",
    class: "assault-rifle",
    military: [11, 20, 28, 36, 43, 52, 59, 66],
    special: [
      s("Scorch", n("kills with a silencer", 50, 125, 25)),
      s("Dune Sea", n("hipfire kills", 20, 75, 10)),
      s("Disperse", n("longshot kills", 30, 100, 15)),
    ],
    source: page("patriot-xmr"),
  },
  {
    id: "cronen-squall",
    name: "Cronen Squall",
    class: "assault-rifle",
    military: [10, 17, 24, 31, 39, 45, 54, 60],
    special: [
      s("Oni", n("point-blank kills", 20, 75, 10)),
      s("Urban Smoke", n("mounted kills", 20, 75, 10)),
      s("Optical Reverb", noDeath(15, 50, 10)),
    ],
    source: page("cronen-squall", false),
  },
  {
    id: "oden",
    name: "Oden",
    class: "assault-rifle",
    military: [12, 21, 25, 33, 39, 46, 53, 59],
    special: [
      s("Dark Moss", n("kills with the Miri 40mm grenade launcher", 25, 75, 15)),
      s("Shale", x("2 kills without reloading", 10, 30, 5)),
      s("Hot Rod", n("kills while aiming down sights", 100, 250, 45)),
    ],
    source: page("oden"),
  },
  {
    id: "han-86",
    name: "Han 86",
    class: "assault-rifle",
    military: [10, 18, 25, 34, 42, 50, 57, 65],
    special: [
      s("Smoke", n("mounted kills", 20, 75, 10)),
      s("Stormwave", n("kills with a silencer", 50, 125, 25)),
      s("Red", noDeath(15, 50, 8)),
    ],
    source: page("han-86"),
  },

  // SMGs
  {
    id: "vel-46",
    name: "VEL 46",
    class: "smg",
    military: [9, 15, 22, 28, 33, 40, 47, 54],
    special: [
      s("Jungle Shadow", n("kills while aiming down sights", 50, 125, 25)),
      s("Ghast", n("kills while prone", 20, 100, 10)),
      s("Gunmetal", n("headshots", 20, 75, 10)),
    ],
    source: page("vel-46"),
  },
  {
    id: "iso-nightshade",
    name: "ISO Nightshade",
    class: "smg",
    military: [12, 19, 25, 31, 38, 44, 50, 57],
    special: [
      s("Black Topo", within10(10, 30, 5)),
      s("Brown", {
        mp: "3 kills without dying, 15 times",
        dmz: "3 kills without taking damage, 50 times",
        wz: "10 longshot kills",
      }),
      s("Asphalt", n("kills while aiming down sights", 50, 125, 25)),
    ],
    source: tracker,
  },
  {
    id: "wz-55-striga",
    name: "WZ.55 Striga",
    class: "smg",
    military: [12, 18, 23, 29, 36, 41, 47, 54],
    special: [
      s("Stellation", n("kills with a silencer", 50, 125, 25)),
      s("Rattlesnake", n("kills while jumping", 20, 50, 10)),
      s("Dark Tan", n("point-blank kills", 40, 100, 20)),
    ],
    source: page("wz-55-striga"),
  },
  {
    id: "ppsh-41",
    name: "PPSh-41",
    class: "smg",
    military: [11, 17, 23, 31, 38, 44, 51, 57],
    special: [
      s("Currents", n("kills while aiming down sights", 100, 250, 45)),
      s("Blackwell", within10(10, 30, 5)),
      s("Iron", n("longshot kills", 20, 75, 10)),
    ],
    source: page("ppsh-41"),
  },
  {
    id: "csg-35",
    name: "CSG-35",
    class: "smg",
    military: [8, 10, 14, 17, 19, 23, 27, 29],
    special: [
      s("Polyhedron", noDeath(20, 30, 5)),
      s("Rind", n("kills with a silencer", 50, 125, 30)),
      s("Black Grip", n("kills while moving", 50, 100, 20)),
    ],
    source: page("csg-35"),
  },
  {
    id: "x-58-nyx",
    name: "X-58 Nyx",
    class: "smg",
    military: [9, 15, 20, 25, 29, 35, 42, 47],
    special: [
      s("Sniper Veil", n("kills while moving", 20, 75, 10)),
      s("Carbonated", n("longshot kills", 20, 75, 10)),
      s("Lime", n("headshots", 40, 100, 20)),
    ],
    source: page("x-58-nyx"),
  },

  // Sniper rifles
  {
    id: "kg-7-vulcan",
    name: "KG-7 Vulcan",
    class: "sniper",
    military: [13, 22, 31, 38, 47, 54, 61, 69],
    special: [
      s("Treeline", n("hipfire kills", 10, 25, 5)),
      s("Spidersilk", n("headshots", 20, 75, 10)),
      s("Tension", x("2 kills without taking damage", 20, 30, 10)),
    ],
    source: page("kg-7-vulcan"),
  },
  {
    id: "signal-50",
    name: "Signal 50",
    class: "sniper",
    military: [10, 18, 28, 35, 43, 52, 57, 67],
    special: [
      s("Anaconda", x("2 kills within 5 seconds", 10, 25, 5)),
      s("Ripplewave", n("quickscope kills", 20, 30, 10)),
      s("Sunburn", n("longshot kills", 40, 100, 20)),
    ],
    source: page("signal-50"),
    overrides: {
      platinum: n("kills while prone", 75, 200, 35),
      harmonicBreak: n("one-shot kills", 75, 200, 35),
    },
  },
  {
    id: "astaroth-57",
    name: "Astaroth .57",
    class: "sniper",
    military: [10, 15, 20, 26, 32, 37, 42, 48],
    special: [
      s("Dry Brush", noDeath(10, 25, 5)),
      s("Backcountry", n("mounted kills", 20, 75, 10)),
      s("Dread Plague", x("2 kills within 5 seconds", 20, 50, 10)),
    ],
    source: page("astaroth-57"),
  },

  // Shotguns
  {
    id: "jak-12",
    name: "JAK 12",
    class: "shotgun",
    military: [10, 17, 24, 31, 38, 44, 51, 57],
    special: [
      s("Landfall", n("kills while jumping", 20, 75, 15)),
      s("High Woods", n("kills while not moving", 30, 150, 15)),
      s("Lowtac", {
        mp: "40 kills while sliding",
        dmz: "100 kills while jumping",
        wz: "20 kills while jumping",
      }),
    ],
    source: page("jak-12"),
    notes: ["Lowtac is sliding in Multiplayer but jumping in DMZ and Warzone on the page."],
  },
  {
    id: "rezi-12",
    name: "Rezi 12",
    class: "shotgun",
    military: [11, 18, 26, 30, 38, 42, 47, 54],
    special: [
      s("Struck Oil", n("point-blank kills", 20, 75, 10)),
      s("Brushstroke", n("longshot kills", 10, 50, 5)),
      s("White Pine", n("kills while jumping", 40, 100, 20)),
    ],
    source: tracker,
  },
  {
    id: "warlord",
    name: "Warlord",
    class: "shotgun",
    military: [13, 19, 25, 30, 37, 43, 49, 55],
    special: [
      s("Redshift", n("kills while moving", 20, 75, 10)),
      s("Corrupted Clay", within10(10, 30, 5)),
      s("Magma Ire", n("kills while prone", 50, 125, 25)),
    ],
    source: page("warlord"),
  },

  // LMGs
  {
    id: "type-73",
    name: "Type 73",
    class: "lmg",
    military: [12, 19, 26, 34, 41, 48, 55, 61],
    special: [
      s("Ash Pine", n("mounted kills", 20, 75, 10)),
      s("Outcrop", within10(10, 30, 5)),
      s("Foxtrail", n("headshots", 40, 100, 20)),
    ],
    source: page("type-73"),
  },
  {
    id: "finn-lmg",
    name: "FiNN LMG",
    class: "lmg",
    military: [12, 18, 24, 31, 37, 42, 48, 53],
    special: [
      s("Desert Tactics", n("point-blank kills", 20, 75, 10)),
      s("Green Tiger", x("2 kills without reloading", 10, 30, 5)),
      s("Thunderhead", n("longshot kills", 30, 100, 15)),
    ],
    source: tracker,
  },
  {
    id: "apoc-338",
    name: "APOC-338",
    class: "lmg",
    military: [9, 15, 22, 26, 33, 40, 44, 51],
    special: [
      s("Phantom Flux", n("hipfire kills", 20, 75, 10)),
      s("Mineral", n("longshot kills", 20, 75, 10)),
      s("Tiger Swipe", n("kills while prone", 100, 250, 45)),
    ],
    source: page("apoc-338"),
  },

  // Marksman rifles
  {
    id: "mosin-nagant",
    name: "Mosin-Nagant",
    class: "marksman-rifle",
    military: [10, 17, 25, 31, 38, 47, 55, 61],
    special: [
      s("Ice Sheer", n("headshots", 25, 75, 15)),
      s("Fractal Snow", {
        mp: "2 kills without reloading, 10 times",
        dmz: "2 kills without dying, 30 times",
        wz: "2 kills without reloading, 5 times",
      }),
      s("Sticker Shock", n("kills while focused", 100, 250, 45)),
    ],
    source: page("mosin-nagant"),
  },
  {
    id: "oris-86",
    name: "Oris 8.6",
    class: "marksman-rifle",
    military: [11, 18, 27, 33, 42, 49, 55, 61],
    special: [
      s("Hibiscus", n("quickscope kills", 10, 50, 5)),
      s("Fire Topo", within10(20, 50, 10)),
      s("Deep Space", noDeath(15, 50, 10)),
    ],
    source: page("oris-86"),
  },
  {
    id: "mar-9",
    name: "MAR-9",
    class: "marksman-rifle",
    military: [10, 19, 29, 38, 45, 52, 58, 69],
    special: [
      s("Mangrove", n("mounted kills", 20, 75, 10)),
      s("Fungal Grid", n("kills while crouched", 25, 75, 15)),
      s("White", n("longshot kills", 30, 100, 15)),
    ],
    source: tracker,
  },

  // Pistols
  {
    id: "krait-p68",
    name: "Krait P68",
    class: "pistol",
    military: [10, 14, 18, 22, 25, 28, 32, 35],
    special: [
      s("Off Grid", {
        mp: "15 kills while ledge hanging",
        dmz: "50 kills while ledge hanging",
        wz: "10 sliding kills",
      }),
      s("Urban Flamingo", n("point-blank kills", 15, 50, 10)),
      s("Smokescreen", n("kills with a silencer", 50, 125, 25)),
    ],
    source: page("krait-p68"),
  },
  {
    id: "sang-9mm",
    name: "SANG 9mm",
    class: "pistol",
    military: [9, 13, 17, 21, 25, 28, 31, 35],
    special: [
      s("Autumn", n("kills while aiming down sights", 25, 75, 15)),
      s("Snakeskin", {
        mp: "3 kills without dying, 5 times",
        dmz: "3 kills without taking damage, 15 times",
        wz: "3 kills without dying, 3 times",
      }),
      s("Space Time", n("kills while using akimbo", 50, 125, 25)),
    ],
    source: tracker,
  },
  {
    id: "mojave-357",
    name: "Mojave .357",
    class: "pistol",
    military: [9, 13, 18, 22, 26, 30, 35, 40],
    special: [
      s("Miami", {
        mp: "15 one-shot kills",
        dmz: "50 one-shot kills",
        wz: "10 kills without taking damage from the target",
      }),
      s("Wallpaper", x("2 kills without reloading", 10, 20, 5)),
      s("Garland", n("point-blank kills", 30, 75, 15)),
    ],
    source: page("mojave-357"),
  },
  {
    id: "50-gs",
    name: ".50 GS",
    class: "pistol",
    military: [10, 16, 22, 28, 32, 36, 40, 46],
    special: [
      s("Frosted", n("headshots", 20, 75, 10)),
      s("Splatter Ops", within10(7, 20, 5)),
      s("Red Tiger", n("point-blank kills", 30, 75, 15)),
    ],
    source: page("50-gs"),
  },

  // Launchers
  {
    id: "pila",
    name: "PILA",
    class: "launcher",
    military: shortLadder,
    special: [
      s("Frontier", n("direct-hit kills", 10, 25, 5)),
      s("Sandwash", {
        mp: "5 double kills",
        dmz: "100 double kills",
        wz: "2 kills within 10 seconds, 3 times",
      }),
      s("Digital Fall", n("killstreaks or vehicles destroyed", 30, 50, 15)),
    ],
    source: tracker,
  },
  {
    id: "jokr",
    name: "JOKR",
    class: "launcher",
    military: shortLadder,
    special: [
      s("Thicket", within10(5, 15, 3)),
      s("Tectonic", n("longshot kills", 10, 25, 5)),
      s("Blue Tiger", n("killstreaks or vehicles destroyed", 30, 50, 15)),
    ],
    source: page("jokr"),
    notes: [
      "The page does not name its class. Launcher by the class counts and its Launcher challenges; check in game.",
    ],
  },
  {
    id: "pm-40-anvil",
    name: "PM-40 Anvil",
    class: "launcher",
    military: shortLadder,
    special: [
      s("Night Snow", n("direct-hit kills", 25, 25, 10)),
      s("Recursive", x("2 kills without reloading", 5, 20, 3)),
      s("Urban Standard", n("kills while moving", 40, 100, 20)),
    ],
    source: page("pm-40-anvil"),
  },
  {
    id: "rpg-8",
    name: "RPG-8",
    class: "launcher",
    military: shortLadder,
    special: [
      s("Digi Bark", n("kills while prone", 10, 25, 5)),
      s("Stone Bits", n("longshot kills", 10, 25, 5)),
      s("Bubblegum Ops", n("killstreaks or vehicles destroyed", 30, 50, 15)),
    ],
    source: page("rpg-8"),
  },

  // Melee
  {
    id: "fss-carbon-edge-1095",
    name: "FSS Carbon Edge 1095",
    class: "melee",
    military: shortLadder,
    special: [
      s("Raster Lite", n("kills while jumping", 25, 100, 15)),
      s("Stockpile", n("heavy melee finisher kills", 25, 75, 15)),
      s("Deathbed", x("2 kills within 5 seconds", 25, 50, 15)),
    ],
    source: page("fss-carbon-edge-1095"),
  },
  {
    id: "zlr-talonhawk",
    name: "ZLR Talonhawk",
    class: "melee",
    military: shortLadder,
    special: [
      s("Chemical Remix", n("kills while jumping", 25, 100, 15)),
      s("Peat", n("heavy melee finisher kills", 25, 75, 15)),
      s("Reef Wash", x("2 kills within 5 seconds", 25, 50, 15)),
    ],
    source: page("zlr-talonhawk"),
  },
];

/** Account-wide Mastery camos, per mode, in the tracker's order. */
export const MASTERY: { id: string; name: string; mode: "mp" | "dmz"; challenge: string }[] = [
  {
    id: "mercurial-drift",
    name: "Mercurial Drift",
    mode: "mp",
    challenge: "10 kills in a match, 250 times",
  },
  {
    id: "polyatomic-reforged",
    name: "Polyatomic Reforged",
    mode: "mp",
    challenge: "3 kills without taking damage, 300 times",
  },
  {
    id: "orion-reforged",
    name: "Orion Reforged",
    mode: "mp",
    challenge: "5 kills without dying, 500 times",
  },
  { id: "chiral", name: "Chiral", mode: "dmz", challenge: "2500 Tier 3+ enemy kills" },
  {
    id: "ripple-tide",
    name: "Ripple Tide",
    mode: "dmz",
    challenge: "Exfil 2 LT dog tags in one deployment, 50 times",
  },
  {
    id: "helio",
    name: "Helio",
    mode: "dmz",
    challenge: "25000 kills with Legendary weapons on a max-level Operator",
  },
];

/** The Weapon Prestige track, the same on every weapon. It has no gates. */
export const PRESTIGE: { id: string; name: string; challenge: string }[] = [
  { id: "pyroclast", name: "Pyroclast", challenge: "Reach Weapon Prestige 1" },
  {
    id: "pyroclast-terminus",
    name: "Pyroclast Terminus",
    challenge: "Reach the max level of Weapon Prestige 1",
  },
  {
    id: "pyroclast-scatter",
    name: "Pyroclast Scatter",
    challenge: "Reach Weapon Prestige Master level 150",
  },
  {
    id: "pyroclast-cascade",
    name: "Pyroclast Cascade",
    challenge: "Reach Weapon Prestige Master level 250",
  },
];

/**
 * The gates, from the tracker's headers (the owner's choice on 2026-12-07; its FAQ disagrees, so each
 * carries a check-in-game confidence). The counts are data: a season that changes them is a new pack.
 */
export const GATES = {
  /** Platinum on a weapon waits for Gold on every weapon of its class. */
  platinum: { needs: "gold", scope: "class" as const, confidence: 0.7 },
  /** Harmonic Break on a weapon waits for Platinum on 33 weapons. */
  harmonicBreak: { needs: "platinum", count: 33, confidence: 0.6 },
  /** Divergence (once per account) and the Mastery camos wait for Harmonic Break on 33 weapons. */
  endgame: { needs: "harmonic-break", count: 33, confidence: 0.8 },
};

export const SOURCES = [
  { url: "https://codmunity.gg/camo-tracker/mw4", read: "2026-12-07", what: "Ladder, gates" },
  { url: "https://codmunity.gg/camo-tracker/guide/mw4", read: "2026-12-07", what: "Class table" },
  { url: "https://codmunity.gg/camo-tracker/mw4-mastery", read: "2026-12-07", what: "Mastery" },
  { url: "https://codmunity.gg/camo-tracker/mw4-prestige", read: "2026-12-07", what: "Prestige" },
  { url: "https://codmunity.gg/tier-list/mw4", read: "2026-12-07", what: "Weapon classes" },
  { url: "https://codmunity.gg/weapon/mw4/<id>", read: "2026-12-07", what: "Per-weapon camos" },
];
