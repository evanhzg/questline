// The library's classics (5.11.2): the vanilla builds every pack plays on, and a few Create farms, that
// Questline writes into the library itself, with their 3D models. Each names words to find the
// walkthrough step it fits (`library-cli.ts` picks the first step whose title has one), or none.
import type { BuildDraft } from "../builds";
import type { Structure } from "../structure";
import { Draft, type Props } from "./draft";

export type Classic = Omit<BuildDraft, "chapter" | "step"> & {
  /** Words for the walkthrough step it fits, best first; the first step of the book when none fits. */
  match: string[];
  /** Its model: drawn here, or the name of a file in `found/` (credited there). */
  model: (() => Structure) | { found: string };
};

const water = { block: "minecraft:water", props: { level: "0" } };
const flowing = (level: number) => ({ block: "minecraft:water", props: { level: String(level) } });
const lava = { block: "minecraft:lava", props: { level: "0" } };
const hopper = (facing: "down" | "north" | "south" | "east" | "west"): Props => ({
  facing,
  enabled: "true",
});
const chest = (facing = "south"): Props => ({ facing, type: "single", waterlogged: "false" });
const observer = (facing: string): Props => ({ facing, powered: "false" });
const piston = (facing: string): Props => ({ facing, extended: "false" });
const dust = (n: string, e: string, s: string, w: string): Props => ({
  north: n,
  east: e,
  south: s,
  west: w,
  power: "0",
});

/** The simplest generator: lava and water in a trench, cobblestone forming between them. */
function cobblestoneGenerator() {
  const d = new Draft().fill([0, 0, 0], [4, 0, 2], "minecraft:cobblestone");
  d.fill([0, 1, 0], [4, 1, 0], "minecraft:cobblestone").fill(
    [0, 1, 2],
    [4, 1, 2],
    "minecraft:cobblestone",
  );
  d.set(0, 1, 1, "minecraft:cobblestone");
  // Lava, the block you mine, a hole one deeper for the water to fall in, the water.
  d.set(1, 1, 1, lava).set(2, 1, 1, "minecraft:cobblestone");
  d.set(3, 0, 1, flowing(1)).set(3, -1, 1, "minecraft:cobblestone");
  d.set(4, 1, 1, water).set(5, 1, 1, "minecraft:cobblestone");
  return d.structure();
}

/** Stone, not cobblestone: lava falls onto the water's flow from above. */
function stoneGenerator() {
  // A trench: a wall, the block you mine, the water's flow, the water.
  const d = new Draft().fill([0, 0, 0], [4, 0, 2], "minecraft:cobblestone");
  d.fill([0, 1, 0], [4, 2, 0], "minecraft:cobblestone").fill(
    [0, 1, 2],
    [4, 2, 2],
    "minecraft:cobblestone",
  );
  d.set(0, 1, 1, "minecraft:cobblestone").set(1, 1, 1, "minecraft:stone");
  d.set(2, 1, 1, flowing(1)).set(3, 1, 1, water).set(4, 1, 1, "minecraft:cobblestone");
  // The lava on the wall, a block up: it runs over the block you mine and falls into the flow.
  d.set(0, 2, 1, lava).set(2, 2, 1, "minecraft:glass").set(3, 2, 1, "minecraft:glass");
  return d.set(-1, 2, 1, "minecraft:cobblestone").structure();
}

/** Basalt: lava flowing over soul soil, next to blue ice. */
function basaltGenerator() {
  const d = new Draft().fill([0, 0, 0], [3, 0, 2], "minecraft:cobblestone");
  d.set(2, 0, 1, "minecraft:soul_soil");
  d.fill([0, 1, 0], [3, 1, 0], "minecraft:glass").fill([0, 1, 2], [3, 1, 2], "minecraft:glass");
  d.set(0, 1, 1, "minecraft:cobblestone")
    .set(1, 1, 1, lava)
    .set(2, 1, 1, "minecraft:basalt", { axis: "y" });
  return d.set(3, 1, 1, "minecraft:blue_ice").structure();
}

/** Three across, two sources at the ends: the middle refills itself. */
function infiniteWater() {
  const d = new Draft().fill([0, 0, 0], [4, 0, 2], "minecraft:cobblestone");
  d.fill([0, 1, 0], [4, 1, 0], "minecraft:cobblestone").fill(
    [0, 1, 2],
    [4, 1, 2],
    "minecraft:cobblestone",
  );
  d.set(0, 1, 1, "minecraft:cobblestone").set(4, 1, 1, "minecraft:cobblestone");
  return d.fill([1, 1, 1], [3, 1, 1], water).structure();
}

/**
 * Sugar cane on sand by a water row, hoppers under the water. Behind each cane a piston at its second
 * block; over the piston an observer watching the third, whose pulse runs down a dust to the piston.
 */
function sugarCaneFarm() {
  const d = new Draft();
  const n = 6;
  for (let x = 0; x < n; x++) {
    d.set(x, -1, 0, "minecraft:hopper", hopper(x === 0 ? "west" : "west"));
    d.set(x, 0, 0, water).set(x, 0, 1, "minecraft:sand");
    d.set(x, 1, 1, "minecraft:sugar_cane", { age: "0" }).set(x, 2, 1, "minecraft:sugar_cane", {
      age: "0",
    });
    d.set(x, 0, 2, "minecraft:cobblestone").set(x, 1, 2, "minecraft:cobblestone");
    d.set(x, 2, 2, "minecraft:piston", piston("north"));
    d.set(x, 3, 2, "minecraft:observer", observer("north"));
    d.set(x, 2, 3, "minecraft:cobblestone").set(
      x,
      3,
      3,
      "minecraft:redstone_wire",
      dust("side", "side", "none", "side"),
    );
    d.set(x, 1, -1, "minecraft:glass")
      .set(x, 2, -1, "minecraft:glass")
      .set(x, 0, -1, "minecraft:cobblestone");
  }
  return d.set(-1, -1, 0, "minecraft:chest", chest("east")).structure();
}

/**
 * Melons (or pumpkins): a stem on farmland, the fruit's spot beside it, a piston over the spot. An
 * observer watches the spot; its pulse powers the block under a dust that powers the piston's neighbour.
 */
function melonFarm() {
  const d = new Draft();
  const n = 5;
  for (let x = 0; x < n; x++) {
    d.set(x, 0, 0, "minecraft:farmland", { moisture: "7" }).set(
      x,
      1,
      0,
      "minecraft:attached_melon_stem",
      { facing: "south" },
    );
    d.set(x, 0, 1, "minecraft:dirt").set(x, 1, 1, "minecraft:melon");
    d.set(x, 2, 1, "minecraft:piston", piston("down"));
    d.set(x, 0, 2, "minecraft:cobblestone").set(x, 1, 2, "minecraft:observer", observer("north"));
    d.set(x, 2, 2, "minecraft:cobblestone");
    d.set(x, 0, 3, "minecraft:cobblestone").set(x, 1, 3, "minecraft:cobblestone");
    d.set(x, 2, 3, "minecraft:redstone_wire", dust("side", "side", "none", "side"));
    d.set(x, -1, 1, "minecraft:hopper", hopper("west"));
  }
  d.set(2, 0, -1, water);
  for (const x of [0, 1, 3, 4]) d.set(x, 0, -1, "minecraft:cobblestone");
  return d.set(-1, -1, 1, "minecraft:chest", chest("east")).structure();
}

/** Wheat: a 9 by 9 field watered from the middle, under a fence. */
function wheatFarm() {
  const d = new Draft();
  for (let z = 0; z < 9; z++)
    for (let x = 0; x < 9; x++) {
      if (x === 4 && z === 4) {
        d.set(x, 0, z, water).set(x, 1, z, "minecraft:oak_slab", {
          type: "bottom",
          waterlogged: "false",
        });
        continue;
      }
      d.set(x, 0, z, "minecraft:farmland", { moisture: "7" }).set(x, 1, z, "minecraft:wheat", {
        age: "7",
      });
    }
  for (let i = -1; i <= 9; i++) {
    d.set(i, 1, -1, "minecraft:oak_fence").set(i, 1, 9, "minecraft:oak_fence");
    d.set(-1, 1, i, "minecraft:oak_fence").set(9, 1, i, "minecraft:oak_fence");
  }
  d.set(4, 1, -1, "minecraft:oak_fence_gate", {
    facing: "north",
    in_wall: "false",
    open: "false",
    powered: "false",
  });
  return d
    .set(5, 1, -2, "minecraft:composter", { level: "0" })
    .set(3, 1, -2, "minecraft:chest", chest("north"))
    .structure();
}

/** Iron golems: three villagers in beds by their workstations, a zombie in sight, the golem dropping to lava. */
function ironGolemFarm() {
  const d = new Draft();
  // The villagers' pod, raised: a glass box with three beds and three composters.
  d.fill([0, 4, 0], [4, 4, 3], "minecraft:cobblestone");
  d.shell([0, 4, 0], [4, 7, 3], "minecraft:glass");
  for (let y = 5; y <= 6; y++)
    for (let z = 1; z <= 2; z++) for (let x = 1; x <= 3; x++) d.clear(x, y, z);
  for (const x of [1, 2, 3]) {
    d.set(x, 5, 1, "minecraft:red_bed", { facing: "south", part: "foot", occupied: "false" });
    d.set(x, 5, 2, "minecraft:red_bed", { facing: "south", part: "head", occupied: "false" });
  }
  for (const x of [1, 2, 3]) d.set(x, 6, 2, "minecraft:composter", { level: "0" });
  // The zombie's cell beside it, in a boat on the ground.
  d.shell([5, 4, 0], [7, 7, 3], "minecraft:glass");
  for (let y = 5; y <= 6; y++) for (let z = 1; z <= 2; z++) d.clear(6, y, z);
  // The golems spawn on the platform below and fall into the lava blade over the hopper.
  d.fill([-2, 0, -2], [6, 0, 5], "minecraft:cobblestone");
  d.fill([-2, 1, -2], [6, 1, -2], "minecraft:cobblestone").fill(
    [-2, 1, 5],
    [6, 1, 5],
    "minecraft:cobblestone",
  );
  d.fill([-2, 1, -1], [-2, 1, 4], "minecraft:cobblestone").fill(
    [6, 1, -1],
    [6, 1, 4],
    "minecraft:cobblestone",
  );
  d.clear(2, 0, 1)
    .set(2, -1, 1, "minecraft:hopper", hopper("down"))
    .set(2, -2, 1, "minecraft:chest", chest());
  d.set(2, 1, 1, "minecraft:oak_sign", { rotation: "0", waterlogged: "false" });
  return d.set(2, 2, 1, lava).structure();
}

/** A dark room: monsters spawn on the dark floor, water pushes them to the middle, the drop kills them. */
function darkRoomMobFarm() {
  const d = new Draft();
  const top = 22;
  // The spawning floor, 9 by 9 with walls and a roof; water runs from the walls to the middle.
  d.fill([0, top, 0], [8, top, 8], "minecraft:cobblestone");
  d.shell([-1, top, -1], [9, top + 3, 9], "minecraft:cobblestone");
  for (let y = top + 1; y <= top + 2; y++)
    for (let z = 0; z <= 8; z++) for (let x = 0; x <= 8; x++) d.clear(x, y, z);
  for (let i = 0; i <= 8; i++) {
    d.set(i, top + 1, 0, water).set(i, top + 1, 8, water);
    d.set(0, top + 1, i, water).set(8, top + 1, i, water);
  }
  for (const [x, z] of [
    [4, 0],
    [4, 8],
    [0, 4],
    [8, 4],
  ] as const)
    d.clear(x, top + 1, z);
  d.clear(4, top, 4);
  // The drop: a 1 by 1 shaft, then a hopper and a chest where you stand.
  for (let y = 1; y < top; y++)
    for (const [dx, dz] of [
      [-1, 0],
      [1, 0],
      [0, -1],
      [0, 1],
    ] as const)
      d.set(4 + dx, y, 4 + dz, "minecraft:cobblestone");
  d.set(4, 0, 4, "minecraft:hopper", hopper("south")).set(
    4,
    0,
    5,
    "minecraft:chest",
    chest("north"),
  );
  return d.set(4, -1, 4, "minecraft:cobblestone").structure();
}

/** Hoppers feed a furnace from above (what to smelt) and from the side (fuel); one below takes the result. */
function autoSmelter() {
  return new Draft()
    .set(0, 2, 0, "minecraft:chest", chest())
    .set(0, 1, 0, "minecraft:hopper", hopper("down"))
    .set(0, 0, 0, "minecraft:furnace", { facing: "south", lit: "false" })
    .set(1, 1, 0, "minecraft:chest", chest())
    .set(1, 0, 0, "minecraft:hopper", hopper("west"))
    .set(0, -1, 0, "minecraft:hopper", hopper("down"))
    .set(0, -2, 0, "minecraft:chest", chest())
    .structure();
}

const parts = (...p: [string, number][]) => p.map(([item, count]) => ({ item, count }));

type ChapterSteps = { id: string; position: number; steps: { id: string; title: string }[] };

/**
 * The walkthrough step a classic fits: the earliest step whose title has its first word (as a whole
 * word, any case), else its second, and so on; the walkthrough's first step when none has any.
 */
export function stepFor(
  match: string[],
  chapters: ChapterSteps[],
): { chapter: string; step: string } | null {
  const ordered = [...chapters].sort((a, b) => a.position - b.position);
  for (const word of match) {
    const re = new RegExp(`\\b${word.replace(/[^a-z0-9 ]/gi, "")}\\b`, "i");
    for (const c of ordered) {
      const s = c.steps.find((x) => re.test(x.title));
      if (s) return { chapter: c.id, step: s.id };
    }
  }
  const first = ordered.find((c) => c.steps.length);
  return first ? { chapter: first.id, step: first.steps[0]!.id } : null;
}

/** A classic's model. */
export const classicModel = (c: Classic, found: (name: string) => Structure) =>
  "found" in c.model ? found(c.model.found) : c.model();

export const CLASSICS: Classic[] = [
  {
    key: "classic-cobblestone-generator",
    title: "Cobblestone generator",
    kind: "farm",
    summary:
      "The first build of any skyblock or stone-poor start: lava and water in a short trench make cobblestone forever, one block at a time. Mine it with any pickaxe; a block breaker or a quarry makes it automatic later.",
    match: ["cobblestone", "cobble", "stone"],
    machines: parts(["minecraft:lava_bucket", 1], ["minecraft:water_bucket", 1]),
    materials: parts(["minecraft:cobblestone", 24]),
    steps: [
      "Dig a trench four blocks long and one deep, with walls on both sides.",
      "Dig the third block of the trench one deeper: that hole keeps the water from reaching the lava.",
      "Pour the water at the far end, past the hole: it falls into it.",
      "Pour the lava at the other end. The block between the lava and the hole turns to cobblestone.",
      "Mine that block; it comes back in about a second.",
    ],
    model: cobblestoneGenerator,
  },
  {
    key: "classic-stone-generator",
    title: "Stone generator",
    kind: "farm",
    summary:
      "Smooth stone straight from the generator, no smelting: lava running down onto water's flow makes stone instead of cobblestone. Mine it with Silk Touch to keep it as stone.",
    match: ["stone", "smooth stone"],
    machines: parts(["minecraft:lava_bucket", 1], ["minecraft:water_bucket", 1]),
    materials: parts(["minecraft:cobblestone", 30], ["minecraft:glass", 1]),
    steps: [
      "Make a one-wide trench three blocks long with walls, and pour the water at one end.",
      "Build a block above the trench's other end, and a ledge above that for the lava.",
      "Pour the lava on the ledge so it runs down onto the block next to the water.",
      "Where the falling lava meets the water's flow, stone forms. Mine it with Silk Touch to keep it as stone.",
    ],
    model: stoneGenerator,
  },
  {
    key: "classic-basalt-generator",
    title: "Basalt generator",
    kind: "farm",
    summary:
      "Endless basalt for building: lava flowing over soul soil, beside blue ice, turns to basalt. Needs blue ice (trade or find it in icebergs) and soul soil from the Nether.",
    match: ["basalt", "nether", "blue ice"],
    machines: parts(
      ["minecraft:lava_bucket", 1],
      ["minecraft:blue_ice", 1],
      ["minecraft:soul_soil", 1],
    ),
    materials: parts(["minecraft:cobblestone", 12], ["minecraft:glass", 8]),
    steps: [
      "Lay a short floor and put one soul soil block in it.",
      "Put blue ice on one side of the soul soil, and glass walls along it.",
      "Pour lava on the other side: it runs over the soul soil and turns to basalt next to the blue ice.",
      "Mine the basalt; it comes back.",
    ],
    model: basaltGenerator,
  },
  {
    key: "classic-infinite-water",
    title: "Infinite water source",
    kind: "farm",
    summary:
      "Three blocks in a row with water at both ends: the middle refills every time you take a bucket. Enough water for every farm and machine of the early game.",
    match: ["water", "bucket"],
    machines: parts(["minecraft:water_bucket", 2]),
    materials: parts(["minecraft:cobblestone", 27]),
    steps: [
      "Dig a hole three blocks long, one wide and one deep, with a wall around it.",
      "Pour one water bucket at each end.",
      "Take water from the middle: it refills at once. A pump or a sink can draw from it forever.",
    ],
    model: infiniteWater,
  },
  {
    key: "classic-sugar-cane-farm",
    title: "Automatic sugar cane farm",
    kind: "farm",
    summary:
      "Sugar cane for paper and sugar without lifting a finger: observers watch the cane grow and fire pistons that break it, and hoppers under the water collect it into a chest.",
    match: ["sugar cane", "paper", "sugar", "book"],
    machines: parts(
      ["minecraft:sugar_cane", 6],
      ["minecraft:piston", 6],
      ["minecraft:observer", 6],
      ["minecraft:hopper", 6],
      ["minecraft:chest", 1],
    ),
    materials: parts(
      ["minecraft:sand", 6],
      ["minecraft:water_bucket", 2],
      ["minecraft:redstone", 6],
      ["minecraft:cobblestone", 24],
      ["minecraft:glass", 12],
    ),
    steps: [
      "Put a row of hoppers into a chest, and water on top of the hoppers.",
      "Put a row of sand beside the water and plant sugar cane on it.",
      "Behind the cane, two blocks up, a row of pistons facing the cane.",
      "On top of each piston, an observer facing the cane's third block.",
      "Behind each observer, redstone dust on a block that touches the piston.",
      "A glass wall on the water's other side keeps the cane from flying off.",
    ],
    model: sugarCaneFarm,
  },
  {
    key: "classic-melon-pumpkin-farm",
    title: "Automatic melon and pumpkin farm",
    kind: "farm",
    summary:
      "Melons or pumpkins on their own: an observer sees the fruit appear and a piston breaks it into a hopper. Good food early, and pumpkins and melons are wanted by many recipes and by villagers.",
    match: ["melon", "pumpkin", "food"],
    machines: parts(
      ["minecraft:melon_seeds", 5],
      ["minecraft:piston", 5],
      ["minecraft:observer", 5],
      ["minecraft:hopper", 5],
      ["minecraft:chest", 1],
    ),
    materials: parts(
      ["minecraft:dirt", 5],
      ["minecraft:water_bucket", 1],
      ["minecraft:redstone", 5],
      ["minecraft:cobblestone", 24],
    ),
    steps: [
      "Hoe a row of farmland with water next to it and plant melon or pumpkin seeds.",
      "Beside it, a row of dirt for the fruit, with hoppers under it into a chest.",
      "Over each dirt block, a piston facing down.",
      "Behind each fruit spot, an observer facing it.",
      "Behind the observer, a block with redstone dust on it next to the block beside the piston.",
      "When a fruit grows, the observer fires and the piston breaks it; the hopper takes it.",
    ],
    model: melonFarm,
  },
  {
    key: "classic-wheat-farm",
    title: "Wheat farm",
    kind: "farm",
    summary:
      "The classic 9 by 9 field: one water block in the middle keeps all 80 farmland wet. Wheat for bread and for breeding cows and sheep, with a composter for the extra seeds.",
    match: ["wheat", "bread", "farm", "food"],
    machines: parts(
      ["minecraft:wheat_seeds", 80],
      ["minecraft:composter", 1],
      ["minecraft:chest", 1],
    ),
    materials: parts(
      ["minecraft:water_bucket", 1],
      ["minecraft:oak_fence", 40],
      ["minecraft:oak_fence_gate", 1],
      ["minecraft:oak_slab", 1],
    ),
    steps: [
      "Clear a 9 by 9 square of dirt and put a water block in the middle, a slab over it.",
      "Hoe every block around it and plant seeds.",
      "Fence it in so animals keep out, with a gate.",
      "Harvest when the wheat is fully grown, and replant; compost the spare seeds into bone meal.",
    ],
    model: wheatFarm,
  },
  {
    key: "classic-iron-golem-farm",
    title: "Iron golem farm",
    kind: "farm",
    summary:
      "Iron without mining: three villagers with beds and workstations, scared by a zombie they can see, call iron golems that fall into lava and drop their iron into a hopper.",
    match: ["iron", "villager", "golem"],
    machines: parts(
      ["minecraft:red_bed", 3],
      ["minecraft:composter", 3],
      ["minecraft:hopper", 1],
      ["minecraft:chest", 1],
      ["minecraft:lava_bucket", 1],
    ),
    materials: parts(
      ["minecraft:glass", 60],
      ["minecraft:cobblestone", 100],
      ["minecraft:oak_sign", 1],
      ["minecraft:oak_boat", 1],
    ),
    steps: [
      "Build a raised glass pod with three beds and three workstations (composters).",
      "Bring three villagers into it.",
      "Next to it, a glass cell with a zombie in a boat where the villagers can see it.",
      "Under the pod, a walled platform: the golems spawn there.",
      "In its middle, a hopper into a chest, a sign on the hopper and lava over the sign.",
      "Golems walk into the lava; their iron falls into the hopper.",
    ],
    model: ironGolemFarm,
  },
  {
    key: "classic-dark-room-mob-farm",
    title: "Dark room mob farm",
    kind: "farm",
    summary:
      "Monster drops and experience: monsters spawn on a dark floor, water pushes them into a shaft, and the fall leaves them on one heart for you to finish. Bones, string, gunpowder and arrows.",
    match: ["mob", "monster", "gunpowder", "string", "bone", "experience"],
    machines: parts(["minecraft:hopper", 1], ["minecraft:chest", 1], ["minecraft:water_bucket", 8]),
    materials: parts(["minecraft:cobblestone", 400]),
    steps: [
      "High up, at least 22 blocks over where you stand, build a 9 by 9 floor with walls and a roof.",
      "Leave a hole in the middle of the floor.",
      "Pour water along the walls, so it flows to the hole and stops at its edge.",
      "Under the hole, a one-wide shaft down to the ground.",
      "At the bottom, a hopper into a chest, and a gap to hit the monsters through.",
      "Make sure it is dark inside, and light the caves around it so the monsters spawn in it.",
    ],
    model: darkRoomMobFarm,
  },
  {
    key: "classic-auto-smelter",
    title: "Hopper auto-smelter",
    kind: "processing",
    summary:
      "Load a chest and walk away: hoppers feed the furnace what to smelt from above and fuel from the side, and the result drops into a chest below. Chain several furnaces for more speed.",
    match: ["furnace", "smelt", "iron ingot"],
    machines: parts(["minecraft:furnace", 1], ["minecraft:hopper", 3], ["minecraft:chest", 3]),
    materials: parts(),
    steps: [
      "A chest on top of a hopper, on top of a furnace: what to smelt goes in this chest.",
      "A chest and a hopper on the furnace's side, the hopper pointing into it: fuel goes in this chest.",
      "Under the furnace, a hopper into a chest: the results come out there.",
    ],
    model: autoSmelter,
  },
  {
    key: "classic-skyblock-starter-island",
    title: "Skyblock starter island",
    kind: "other",
    summary:
      "The classic island to start a skyblock world on: a little dirt and grass, one oak tree and a chest. Plant the saplings, make a cobblestone generator and grow from there.",
    match: ["skyblock", "island", "start"],
    machines: parts(["minecraft:oak_sapling", 1], ["minecraft:chest", 1]),
    materials: parts(["minecraft:dirt", 55], ["minecraft:grass_block", 26]),
    steps: [
      "Build a small island of dirt topped with grass.",
      "Plant an oak tree on it and put a chest beside it.",
      "Take the tree's saplings and replant them before cutting it all down.",
      "Make a cobblestone generator next.",
    ],
    model: { found: "classic-skyblock-starter-island" },
  },
  {
    key: "classic-fast-cobblestone-farm",
    title: "Fast cobblestone farm",
    kind: "farm",
    summary:
      "A cobblestone farm that breaks its own cobblestone and collects it into barrels: about 27,000 an hour, for compressing, crushing to sand, or any recipe that eats stone. Build it exactly as the model shows: the redstone timing matters.",
    match: ["cobblestone", "cobble", "stone"],
    machines: parts(
      ["minecraft:observer", 4],
      ["minecraft:piston", 2],
      ["minecraft:hopper", 12],
      ["minecraft:barrel", 8],
      ["minecraft:repeater", 14],
    ),
    materials: parts(
      ["minecraft:smooth_stone", 30],
      ["minecraft:stone_brick_stairs", 22],
      ["minecraft:smooth_stone_slab", 16],
      ["minecraft:lava_bucket", 9],
      ["minecraft:water_bucket", 11],
      ["minecraft:redstone", 4],
      ["minecraft:note_block", 3],
    ),
    steps: [
      "Build it from the model layer by layer, bottom first: the redstone has to match.",
      "Put the lava and water in last.",
      "Empty the barrels as they fill, or run hoppers from them to your storage.",
    ],
    model: { found: "classic-fast-cobblestone-farm" },
  },
  {
    key: "classic-dark-oak-tree-farm",
    title: "Dark oak tree farm",
    kind: "farm",
    summary:
      "A big wood farm: dark oak trees grown with bone meal and cut by machines, the logs carried by water to chests. A lot of wood an hour; it takes time and materials to build.",
    match: ["wood", "log", "tree", "dark oak"],
    machines: parts(
      ["minecraft:observer", 32],
      ["minecraft:dispenser", 3],
      ["minecraft:dropper", 12],
      ["minecraft:hopper", 45],
      ["minecraft:chest", 16],
    ),
    materials: parts(
      ["minecraft:smooth_stone", 250],
      ["minecraft:smooth_stone_slab", 290],
      ["minecraft:redstone", 48],
      ["minecraft:scaffolding", 31],
      ["minecraft:water_bucket", 20],
      ["minecraft:dark_oak_sapling", 4],
    ),
    steps: [
      "Build it from the model layer by layer, bottom first: the redstone has to match.",
      "Fill the dispensers with bone meal and the droppers with saplings.",
      "Start it, and empty the chests as they fill.",
    ],
    model: { found: "classic-dark-oak-tree-farm" },
  },
  {
    key: "classic-create-iron-farm",
    title: "Create iron farm (crushed gravel)",
    kind: "farm",
    summary:
      "Iron from cobblestone with Create: a drill mines cobblestone from a generator, crushing wheels turn it to gravel, and washing the gravel gives iron nuggets.",
    match: ["crushing", "create", "iron"],
    machines: parts(
      ["create:mechanical_drill", 1],
      ["create:crushing_wheel", 2],
      ["create:encased_fan", 1],
      ["create:mechanical_press", 1],
      ["create:depot", 1],
      ["create:basin", 1],
    ),
    materials: parts(["create:belt_connector", 8], ["create:shaft", 7], ["minecraft:chest", 1]),
    steps: [
      "Make a cobblestone generator with a mechanical drill facing the block that forms.",
      "Belt the cobblestone to a pair of crushing wheels, turning inwards.",
      "Run the gravel past an encased fan blowing through water to wash it.",
      "Collect the nuggets and flint into a chest.",
    ],
    model: { found: "classic-create-iron-farm" },
  },
  {
    key: "classic-create-tree-farm",
    title: "Create tree farm",
    kind: "farm",
    summary:
      "Wood with Create: a deployer plants the sapling and a mechanical saw cuts the tree when it grows, on one rotating shaft.",
    match: ["create", "wood", "tree", "log"],
    machines: parts(["create:deployer", 1], ["create:mechanical_saw", 1]),
    materials: parts(
      ["create:shaft", 2],
      ["create:cogwheel", 2],
      ["create:large_cogwheel", 2],
      ["minecraft:dirt", 1],
    ),
    steps: [
      "Put a dirt block, a deployer over it holding saplings, and a saw facing the trunk.",
      "Power both from one shaft.",
      "Collect the logs with a funnel or a chute.",
    ],
    model: { found: "classic-create-tree-farm" },
  },
  {
    key: "classic-create-crop-farm",
    title: "Create crop farm",
    kind: "farm",
    summary:
      "Harvest a field without walking it: mechanical harvesters on a piston sweep over the crops, pick what is ripe and leave the crop to regrow.",
    match: ["create", "wheat", "crop", "farm"],
    machines: parts(["create:mechanical_harvester", 5], ["create:mechanical_piston", 1]),
    materials: parts(
      ["create:piston_extension_pole", 2],
      ["create:andesite_casing", 5],
      ["minecraft:wheat_seeds", 10],
      ["minecraft:water_bucket", 2],
    ),
    steps: [
      "Plant a row of crops beside water.",
      "Over them, a row of mechanical harvesters on andesite casing.",
      "Move the harvesters with a mechanical piston, or put them on a train.",
      "Collect the drops with funnels or hoppers.",
    ],
    model: { found: "classic-create-crop-farm" },
  },
];
