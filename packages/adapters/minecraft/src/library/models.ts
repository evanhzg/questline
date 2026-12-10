// The library's builds in 3D, drawn by Questline (5.11.2): a model per build key, from the build's own
// parts and the multiblocks' known shapes. They guide the layout; the real build may differ. Builds with
// no model here get `autoModel`: their machines in a row, joined by their cables and pipes.
import type { BlockState, Structure } from "../structure";
import { ae2Part, Draft, type Place, type Props } from "./draft";

type Dir = "north" | "south" | "east" | "west" | "up" | "down";
const f = (facing: Dir, more: Props = {}): Props => ({ facing, ...more });
const axis = (a: "x" | "y" | "z"): Props => ({ axis: a });
/** Industrial Foregoing's machines turn with `subfacing`. */
const sf = (to: "north" | "south" | "east" | "west"): Props => ({ subfacing: to });
const cable = ae2Part("ae2:fluix_glass_cable");
/** Integrated Dynamics parts sit on its cable, as AE2's do. */
const idPart = (item: string): BlockState => ({ block: "integrateddynamics:cable", item });
const water = { block: "minecraft:water", props: { level: "0" } };
const lava = { block: "minecraft:lava", props: { level: "0" } };

/** A row of machines along x from (x, y, z), a block apart, each facing `facing`. */
function row(d: Draft, x: number, y: number, z: number, blocks: Place[], props?: Props, gap = 1) {
  blocks.forEach((b, i) => d.set(x + i * (1 + gap), y, z, b, props));
  return d;
}

/** A ring of blocks around (cx, y, cz) at distance r: the 8 compass points. */
function ring8(
  d: Draft,
  cx: number,
  y: number,
  cz: number,
  r: number,
  block: Place,
  props?: Props,
) {
  for (const [dx, dz] of [
    [0, -r],
    [r, -r],
    [r, 0],
    [r, r],
    [0, r],
    [-r, r],
    [-r, 0],
    [-r, -r],
  ] as const)
    d.set(cx + dx, y, cz + dz, block, props);
  return d;
}

/** The four sides of (cx, y, cz) at distance r. */
function cross4(
  d: Draft,
  cx: number,
  y: number,
  cz: number,
  r: number,
  block: Place,
  props?: (dir: Dir) => Props,
) {
  const at: [number, number, Dir][] = [
    [0, -r, "south"],
    [r, 0, "west"],
    [0, r, "north"],
    [-r, 0, "east"],
  ];
  for (const [dx, dz, toward] of at) d.set(cx + dx, y, cz + dz, block, props?.(toward));
  return d;
}

const M: Record<string, () => Draft> = {
  // --- Applied Energistics and add-ons ---------------------------------------------------------------
  "advancedae-quantum-computer": () => {
    const d = new Draft().shell([0, 0, 0], [3, 3, 3], "advanced_ae:quantum_structure");
    d.set(1, 1, 1, "advanced_ae:quantum_unit")
      .set(2, 1, 1, "advanced_ae:quantum_storage_256")
      .set(1, 1, 2, "advanced_ae:quantum_storage_128")
      .set(2, 1, 2, "advanced_ae:quantum_storage_128");
    d.fill([1, 2, 1], [2, 2, 2], "advanced_ae:quantum_accelerator");
    return d.line([4, 1, 1], [7, 1, 1], cable);
  },
  "advancedae-reaction-chamber-line": () =>
    new Draft()
      .set(0, 0, 0, "advanced_ae:reaction_chamber")
      .set(0, 1, 0, "ae2:pattern_provider")
      .line([1, 1, 0], [4, 1, 0], cable),
  "ae2-autocrafting-core": () => {
    const d = new Draft();
    // Two pattern providers, each between two molecular assemblers.
    for (const z of [0, 4]) {
      d.set(1, 0, z, "ae2:pattern_provider").set(0, 0, z, "ae2:molecular_assembler");
      d.set(2, 0, z, "ae2:molecular_assembler");
    }
    // The crafting CPU: two storages, two accelerators.
    d.set(5, 0, 1, "ae2:4k_crafting_storage").set(6, 0, 1, "ae2:4k_crafting_storage");
    d.set(5, 0, 2, "ae2:crafting_accelerator").set(6, 0, 2, "ae2:crafting_accelerator");
    d.line([1, 0, 1], [1, 0, 3], cable).line([2, 0, 2], [4, 0, 2], cable);
    d.line([3, 0, 1], [3, 0, 1], cable).line([3, 0, 3], [3, 0, 3], cable);
    d.line([4, 0, 1], [4, 0, 1], cable).line([4, 0, 3], [4, 0, 3], cable);
    d.set(3, 1, 2, ae2Part("ae2:pattern_encoding_terminal"));
    d.set(4, 1, 2, ae2Part("ae2:pattern_access_terminal"));
    d.set(2, 1, 2, cable).set(5, 1, 2, cable);
    return d;
  },
  "ae2-certus-quartz-farm": () => {
    const d = new Draft().set(1, 1, 1, "ae2:flawless_budding_quartz");
    cross4(d, 1, 1, 1, 1, "ae2:growth_accelerator", (dir) => f(dir));
    d.set(1, 2, 1, ae2Part("ae2:annihilation_plane"));
    d.line([1, 3, 1], [5, 3, 1], cable).line([5, 2, 1], [5, 0, 1], cable);
    d.set(5, 3, 2, ae2Part("ae2:quartz_fiber"));
    d.set(6, 1, 1, ae2Part("ae2:storage_bus")).set(6, 0, 1, ae2Part("ae2:import_bus"));
    return d.set(7, 0, 1, "minecraft:chest");
  },
  "ae2-inscriber-processor-line": () => {
    const d = new Draft();
    for (let i = 0; i < 5; i++) {
      d.set(i * 2, 0, 0, "ae2:inscriber", f("north", { spin: "0" }));
      d.set(i * 2, 1, 0, "ae2:pattern_provider");
    }
    return d.line([0, 1, 1], [8, 1, 1], cable).line([9, 1, 1], [9, 1, 3], cable);
  },
  "ae2-singularity-condenser": () =>
    new Draft()
      .set(0, 0, 0, "ae2:condenser")
      .set(0, 1, 0, "minecraft:hopper", { facing: "down" })
      .set(0, 2, 0, "minecraft:chest")
      .line([1, 0, 0], [2, 0, 0], "mekanism:ultimate_mechanical_pipe")
      .set(3, 0, 0, "cookingforblockheads:sink"),
  "ae2-starter-me-storage": () => {
    const d = new Draft()
      .set(0, 0, 0, "ae2:controller")
      .set(0, 0, 1, "ae2:energy_acceptor")
      .set(0, 0, 2, "ae2:energy_cell")
      .set(2, 0, 0, "ae2:drive", f("south", { spin: "0" }));
    d.line([1, 0, 0], [1, 0, 4], cable).line([2, 0, 2], [4, 0, 2], cable);
    d.set(2, 1, 2, ae2Part("ae2:crafting_terminal"));
    d.set(5, 0, 2, ae2Part("ae2:storage_bus")).set(6, 0, 2, "minecraft:chest");
    return d;
  },

  // --- Mob farms -------------------------------------------------------------------------------------
  "apotheosis-spawner-mob-farm": () => spawnerRoom("minecraft:spawner"),
  "mob-grinding-utils-entity-spawner-farm": () =>
    spawnerRoom("mob_grinding_utils:entity_spawner").set(
      6,
      0,
      2,
      "mob_grinding_utils:xpsolidifier",
    ),

  // --- Ars Nouveau -----------------------------------------------------------------------------------
  "ars-nouveau-enchanting-station": () => {
    const d = new Draft()
      .set(0, 0, 0, "ars_nouveau:arcane_core")
      .set(0, 1, 0, "ars_nouveau:enchanting_apparatus");
    ring8(d, 0, 0, 0, 3, "ars_nouveau:arcane_pedestal");
    d.set(5, 0, 0, "ars_nouveau:source_jar").set(6, 0, 0, "ars_nouveau:agronomic_sourcelink");
    return d.fill([7, -1, -1], [8, -1, 2], "minecraft:dirt");
  },

  // --- Cobblemon and CobbleWorkers ---------------------------------------------------------------------
  "cobblemon-fossil-resurrection-station": () =>
    new Draft()
      .set(0, 0, 0, "cobblemon:fossil_analyzer", f("south"))
      .set(0, 1, 0, "cobblemon:monitor", f("south"))
      .set(1, 0, 0, "cobblemon:restoration_tank", f("south", { part: "bottom" }))
      .set(1, 1, 0, "cobblemon:restoration_tank", f("south", { part: "top" })),
  "cobbleworkers-cauldron-lava-farm": () => {
    const d = pasture(0, 0, 0);
    ring8(d, 0, 0, 0, 2, "minecraft:cauldron");
    return d.set(3, 0, 0, "minecraft:chest");
  },
  "cobbleworkers-pasture-crop-farm": () => {
    const d = pasture(0, 0, 0);
    d.fill([-3, -1, -3], [3, -1, -2], "minecraft:farmland", { moisture: "7" });
    d.fill([-3, 0, -3], [3, 0, -2], "minecraft:wheat", { age: "7" });
    d.set(0, -1, -4, water);
    row(
      d,
      -3,
      0,
      2,
      ["minecraft:chest", "minecraft:chest", "minecraft:chest", "minecraft:chest"],
      undefined,
      1,
    );
    return d
      .set(-3, 1, 2, "minecraft:hopper", { facing: "down" })
      .set(-1, 1, 2, "minecraft:hopper", { facing: "down" });
  },
  "cobbleworkers-pokemon-furnace-bank": () => {
    const d = pasture(0, 0, 0);
    for (const x of [2, 4]) {
      d.set(x, 1, 0, "minecraft:chest").set(x, 0, 0, "minecraft:hopper", { facing: "down" });
      d.set(x, -1, 0, "minecraft:furnace", f("north"));
      d.set(x, -2, 0, "minecraft:hopper", { facing: "down" }).set(x, -3, 0, "minecraft:chest");
    }
    return d;
  },

  // --- Cooking for Blockheads ------------------------------------------------------------------------
  "cookingforblockheads-infinite-water": () =>
    new Draft()
      .set(0, 0, 0, "cookingforblockheads:sink", f("south"))
      .line([1, 0, 0], [8, 0, 0], "pipez:fluid_pipe"),
  "cookingforblockheads-multiblock-kitchen": () =>
    row(
      new Draft(),
      0,
      0,
      0,
      [
        "cookingforblockheads:white_fridge",
        "cookingforblockheads:counter",
        "cookingforblockheads:white_oven",
        "cookingforblockheads:cooking_table",
        "cookingforblockheads:sink",
        "cookingforblockheads:counter",
      ],
      f("south"),
      0,
    )
      .set(0, 1, 0, "cookingforblockheads:white_fridge", f("south"))
      .set(1, 2, 0, "cookingforblockheads:cabinet", f("south"))
      .set(5, 2, 0, "cookingforblockheads:cabinet", f("south"))
      .set(5, 1, 0, "cookingforblockheads:cow_jar"),

  // --- Create ----------------------------------------------------------------------------------------
  "create-apricorn-saw-press-bench": () => {
    const d = new Draft().line([0, 1, 0], [7, 1, 0], "create:shaft", axis("x"));
    d.set(-1, 1, 0, "create:water_wheel", f("east")).set(8, 1, 0, "create:water_wheel", f("west"));
    d.set(2, 1, 0, "create:cogwheel", axis("x")).set(5, 1, 0, "create:cogwheel", axis("x"));
    d.set(2, 1, 1, "create:cogwheel", axis("x")).set(5, 1, 1, "create:cogwheel", axis("x"));
    d.set(3, 1, 0, "create:gearbox", axis("y"));
    d.set(2, 0, 2, "create:mechanical_saw", f("up", { axis_along_first: "true" }));
    d.set(5, 2, 2, "create:mechanical_press", f("north")).set(5, 0, 2, "create:depot");
    return d.set(3, 0, 2, "create:depot");
  },
  "create-atm-star-crafter-wall": () => {
    const d = new Draft();
    // 55 crafters: an 8 by 7 wall missing one corner, every crafter passing toward the bottom right.
    for (let y = 0; y < 7; y++)
      for (let x = 0; x < 8; x++)
        if (!(x === 7 && y === 6))
          d.set(
            x,
            y,
            0,
            "create:mechanical_crafter",
            f("south", { pointing: x === 7 ? "down" : "right" }),
          );
    d.set(8, 0, 0, "minecraft:chest");
    d.line([0, 3, 1], [7, 3, 1], "create:shaft", axis("x"));
    d.set(2, 3, 1, "create:cogwheel", axis("x")).set(5, 3, 1, "create:cogwheel", axis("x"));
    d.set(2, 3, 2, "create:cogwheel", axis("x")).set(5, 3, 2, "create:cogwheel", axis("x"));
    d.set(-1, 3, 1, "create:large_water_wheel", axis("x"));
    return d.set(8, 3, 1, "create:large_water_wheel", axis("x"));
  },
  "create-bulk-washing-station": () =>
    new Draft()
      .set(0, 0, 0, "create:encased_fan", f("east"))
      .set(1, 0, 0, water)
      .set(2, 0, 0, "create:depot")
      .line([-1, 0, 0], [-4, 0, 0], "create:shaft", axis("x"))
      .set(-5, 0, 0, "create:water_wheel", f("east"))
      .fill([1, -1, 0], [2, -1, 1], "minecraft:cobblestone")
      .line([1, 0, 1], [1, 0, 1], "minecraft:oak_trapdoor", {
        facing: "north",
        half: "bottom",
        open: "true",
      })
      .line([1, 0, -1], [1, 0, -1], "minecraft:oak_trapdoor", {
        facing: "south",
        half: "bottom",
        open: "true",
      })
      .set(1, 1, 0, "minecraft:oak_trapdoor", { facing: "north", half: "bottom", open: "false" }),
  "create-crushing-wheel-processor": () => {
    const d = new Draft()
      .set(0, 0, 0, "create:crushing_wheel", axis("z"))
      .set(2, 0, 0, "create:crushing_wheel", axis("z"))
      .set(1, 2, 0, "create:chute", { facing: "down", shape: "window" })
      .set(1, 1, 0, "create:chute", { facing: "down", shape: "normal" })
      .set(1, -2, 0, "minecraft:chest");
    d.set(0, 0, 1, "create:encased_chain_drive", axis("z")).set(
      2,
      0,
      1,
      "create:encased_chain_drive",
      axis("z"),
    );
    d.set(1, 0, 2, "create:encased_chain_drive", axis("z")).set(
      1,
      0,
      3,
      "create:gearbox",
      axis("y"),
    );
    d.line([1, 0, 4], [1, 0, 7], "create:shaft", axis("z"));
    d.set(0, 0, 8, "create:large_water_wheel", axis("z"));
    return d.set(4, -2, 0, "minecraft:chest").set(4, 0, 8, "create:large_water_wheel", axis("z"));
  },
  "create-heated-mixing-station": () => {
    const d = new Draft()
      .set(0, 0, 0, "create:blaze_burner")
      .set(0, 1, 0, "create:basin", { facing: "east" })
      .set(0, 3, 0, "create:mechanical_mixer")
      .set(1, 1, 0, "create:depot");
    d.set(0, 3, 1, "create:cogwheel", axis("z")).set(1, 3, 1, "create:large_cogwheel", axis("z"));
    d.set(1, 3, 2, "create:large_cogwheel", axis("z")).line(
      [1, 3, 3],
      [1, 3, 6],
      "create:shaft",
      axis("z"),
    );
    d.set(1, 3, 7, "create:cogwheel", axis("z")).set(1, 3, 8, "create:water_wheel", f("north"));
    return d.set(2, 3, 7, "create:water_wheel", f("north"));
  },
  "create-pokeball-deployer-line": () => {
    const d = new Draft();
    [0, 2, 4].forEach((x) =>
      d.set(x, 2, 0, "create:deployer", f("down", { axis_along_first: "true" })),
    );
    d.set(6, 2, 0, "create:mechanical_press", f("north"));
    [0, 6].forEach((x) => d.set(x, 0, 0, "create:depot"));
    d.line([-1, 2, 1], [7, 2, 1], "create:shaft", axis("x"));
    [0, 2, 4, 6, 1, 5].forEach((x) => d.set(x, 2, 1, "create:cogwheel", axis("x")));
    d.set(3, 2, 1, "create:gearbox", axis("y"));
    d.line([-2, 2, 1], [-4, 2, 1], "create:shaft", axis("x"));
    d.set(-5, 2, 1, "create:water_wheel", f("east"));
    return d.set(8, 2, 1, "create:water_wheel", f("west"));
  },
  "create-steam-engine-boiler": () => {
    const d = new Draft();
    // The boiler: a 2 by 2 tank four high, over four blaze burners.
    d.fill([0, 0, 0], [1, 0, 1], "create:blaze_burner");
    for (let y = 1; y <= 4; y++)
      d.fill([0, y, 0], [1, y, 1], "create:fluid_tank", {
        bottom: String(y === 1),
        top: String(y === 4),
        shape: "window",
      });
    // Four engines on its sides, each turning a shaft.
    const engines: [number, number, number, Dir][] = [
      [-1, 2, 0, "west"],
      [-1, 2, 1, "west"],
      [2, 2, 0, "east"],
      [2, 2, 1, "east"],
    ];
    for (const [x, y, z, out] of engines) {
      d.set(x, y, z, "create:steam_engine", f(out, { face: "wall" }));
      const sx = out === "west" ? x - 1 : x + 1;
      d.set(sx, y, z, "create:shaft", axis("x"));
      d.set(sx + (out === "west" ? -1 : 1), y, z, "create:shaft", axis("x"));
    }
    d.set(-3, 2, 0, "create:encased_chain_drive", axis("x")).set(
      -3,
      2,
      1,
      "create:encased_chain_drive",
      axis("x"),
    );
    d.set(4, 2, 0, "create:encased_chain_drive", axis("x")).set(
      4,
      2,
      1,
      "create:encased_chain_drive",
      axis("x"),
    );
    d.set(4, 3, 0, "create:large_cogwheel", axis("x")).set(-3, 3, 0, "create:cogwheel", axis("x"));
    // Water in: two pumps from a pool, turned by water wheels.
    d.line([0, 5, 0], [0, 5, 3], "create:fluid_pipe").line(
      [1, 5, 3],
      [1, 5, 6],
      "create:fluid_pipe",
    );
    d.set(0, 5, 4, "create:mechanical_pump", f("north")).set(
      1,
      5,
      7,
      "create:mechanical_pump",
      f("north"),
    );
    d.set(0, 5, 5, "create:water_wheel", f("north")).set(1, 5, 8, "create:water_wheel", f("north"));
    return d;
  },
  "create-stock-network-storage": () => {
    const d = new Draft().fill([0, 0, 0], [3, 1, 0], "create:item_vault", {
      axis: "x",
      large: "false",
    });
    d.set(4, 0, 0, "create:packager", f("east")).set(4, 1, 0, "create:packager", f("east"));
    d.set(5, 0, 0, "create:package_frogport").set(5, 1, 1, "create:stock_link");
    d.set(6, 0, 2, "create:stock_ticker", f("west")).set(7, 0, 2, "create:red_seat");
    d.set(5, 2, 0, "create:chain_conveyor").set(9, 2, 0, "create:chain_conveyor");
    d.line([6, 2, 0], [8, 2, 0], "minecraft:chain", axis("x"));
    d.set(9, 0, 0, "create:package_frogport").set(9, 0, 1, "minecraft:chest");
    d.line([5, 3, 0], [5, 3, 0], "create:shaft", axis("y")).set(
      5,
      4,
      0,
      "create:water_wheel",
      f("up"),
    );
    return d;
  },

  // --- Storage and transfer -------------------------------------------------------------------------
  "dimstorage-remote-dropoff": () =>
    new Draft()
      .set(0, 0, 0, "dimstorage:dimensional_chest", f("south"))
      .set(0, -1, 0, "minecraft:hopper", { facing: "down" })
      .set(0, -2, 0, "sophisticatedstorage:chest", f("south"))
      .set(6, 0, 0, "dimstorage:dimensional_chest", f("south")),
  "functionalstorage-drawer-wall": () => {
    const d = new Draft();
    let n = 0;
    for (let y = 0; y < 3; y++)
      for (let x = 0; x < 7; x++) {
        if (x === 3 && y === 1) d.set(x, y, 0, "functionalstorage:storage_controller", f("south"));
        else if (x === 3 || (x === 2 && y === 1) || (x === 4 && y === 1))
          d.set(x, y, 0, "functionalstorage:compacting_drawer", f("south"));
        else if (n++ < 16) d.set(x, y, 0, "functionalstorage:oak_1", f("south"));
      }
    return d;
  },
  "sophisticatedstorage-chest-hub": () => {
    const d = new Draft().set(1, 0, 1, "sophisticatedstorage:controller");
    ring8(d, 1, 0, 1, 1, "sophisticatedstorage:iron_chest", f("south"));
    return d
      .set(5, 0, 1, "sophisticatedstorage:storage_link")
      .set(1, 0, 5, "sophisticatedstorage:storage_link");
  },
  "laserio-multi-type-transfer": () =>
    new Draft()
      .set(0, 0, 0, "minecraft:chest")
      .set(0, 1, 0, "laserio:laser_node")
      .set(6, 0, 0, "minecraft:chest")
      .set(6, 1, 0, "laserio:laser_node"),
  "pipez-filtered-item-sorting": () => {
    const d = new Draft()
      .set(0, 0, 0, "minecraft:chest")
      .line([1, 0, 0], [6, 0, 0], "pipez:item_pipe");
    d.set(3, 0, 1, "pipez:item_pipe").set(6, 0, 1, "pipez:item_pipe");
    return d.set(3, 0, 2, "minecraft:chest").set(6, 0, 2, "minecraft:chest");
  },
  "integratedtunnels-high-speed-transfer": () => {
    const d = new Draft().set(0, 0, 0, "minecraft:chest").set(7, 0, 0, "minecraft:chest");
    d.line([1, 0, 0], [6, 0, 0], "integrateddynamics:cable");
    return d
      .set(1, 0, 0, idPart("integratedtunnels:part_importer_item"))
      .set(6, 0, 0, idPart("integratedtunnels:part_interface_item"));
  },
  "integratedcrafting-autocrafting-network": () => {
    const d = new Draft().line([0, 0, 0], [7, 0, 0], "integrateddynamics:cable");
    d.set(0, 0, 1, "minecraft:crafting_table").set(
      0,
      0,
      0,
      idPart("integratedcrafting:part_interface_crafting"),
    );
    d.set(7, 0, 1, "minecraft:chest").set(7, 0, 0, idPart("integratedtunnels:part_interface_item"));
    d.set(3, 1, 0, idPart("integratedterminals:part_terminal_storage"));
    d.set(4, 1, 0, idPart("integratedterminals:part_terminal_crafting_job"));
    return d.set(5, 0, 2, "integrateddynamics:logic_programmer", f("north"));
  },

  // --- Draconic Evolution ----------------------------------------------------------------------------
  "draconicevolution-draconic-reactor": () => {
    const d = new Draft().set(0, 0, 0, "draconicevolution:reactor_core");
    cross4(d, 0, 0, 0, 5, "draconicevolution:reactor_stabilizer");
    d.set(0, -5, 0, "draconicevolution:reactor_injector", f("up"));
    d.set(0, 0, -6, "draconicevolution:flux_gate").set(0, -6, 0, "draconicevolution:flux_gate");
    return d.fill([-1, -7, -1], [0, -7, 2], "draconicevolution:awakened_draconium_block");
  },
  "draconicevolution-energy-core-storage": () => {
    const d = new Draft().set(0, 0, 0, "draconicevolution:energy_core");
    cross4(d, 0, 0, 0, 4, "draconicevolution:energy_core_stabilizer");
    d.set(2, 3, 0, "draconicevolution:energy_pylon").set(2, 2, 0, "minecraft:glass");
    return d.set(-2, 3, 0, "draconicevolution:energy_pylon").set(-2, 2, 0, "minecraft:glass");
  },
  "draconicevolution-fusion-crafting-station": () => {
    const d = new Draft().set(0, 1, 0, "draconicevolution:crafting_core");
    for (const [dx, dz] of [
      [-3, -1],
      [-3, 1],
      [3, -1],
      [3, 1],
      [-1, -3],
      [1, -3],
      [-1, 3],
      [1, 3],
    ] as const)
      d.set(
        dx,
        1,
        dz,
        "draconicevolution:basic_crafting_injector",
        f(dx === -3 ? "east" : dx === 3 ? "west" : dz < 0 ? "south" : "north"),
      );
    return d
      .set(5, 0, 0, "mekanism:ultimate_energy_cube")
      .set(1, 1, -1, "minecraft:lever", { face: "floor", facing: "north", powered: "false" });
  },

  // --- ExtendedAE -------------------------------------------------------------------------------------
  "extendedae-assembler-matrix": () => {
    const d = new Draft().shell([0, 0, 0], [4, 4, 4], "extendedae:assembler_matrix_wall");
    d.edges([0, 0, 0], [4, 4, 4], "extendedae:assembler_matrix_frame");
    const inner: string[] = [
      ...Array(12).fill("extendedae:assembler_matrix_pattern"),
      ...Array(10).fill("extendedae:assembler_matrix_crafter"),
      ...Array(5).fill("extendedae:assembler_matrix_speed"),
    ];
    let i = 0;
    for (let y = 1; y <= 3; y++)
      for (let z = 1; z <= 3; z++) for (let x = 1; x <= 3; x++) d.set(x, y, z, inner[i++]!);
    return d.line([5, 2, 2], [8, 2, 2], cable);
  },
  "extendedae-circuit-assembler-line": () =>
    new Draft()
      .set(0, 0, 0, "extendedae:circuit_cutter")
      .set(0, 1, 0, "ae2:pattern_provider")
      .set(2, 0, 0, "extendedae:crystal_assembler")
      .set(2, 1, 0, "ae2:pattern_provider")
      .line([0, 2, 0], [2, 2, 0], cable)
      .line([3, 2, 0], [5, 2, 0], cable),

  // --- Immersive Engineering ------------------------------------------------------------------------
  "immersiveengineering-coke-oven-creosote": () =>
    new Draft()
      .fill([0, 0, 0], [2, 2, 2], "immersiveengineering:cokebrick")
      .line([3, 0, 1], [4, 0, 1], "immersiveengineering:fluid_pipe")
      .set(5, 0, 1, "immersiveengineering:wooden_barrel"),
  "immersiveengineering-improved-blast-furnace": () =>
    new Draft()
      .fill([0, 0, 0], [2, 2, 2], "immersiveengineering:blastbrick_reinforced")
      .set(1, 3, 1, "minecraft:hopper", { facing: "down" })
      .set(-1, 0, 1, "immersiveengineering:blastfurnace_preheater", f("east"))
      .set(3, 0, 1, "immersiveengineering:blastfurnace_preheater", f("west"))
      .set(-1, 2, 1, "immersiveengineering:connector_lv", f("down"))
      .set(3, 2, 1, "immersiveengineering:connector_lv", f("down"))
      .set(1, 0, 3, "immersiveengineering:reinforced_crate")
      .set(1, 4, 1, "immersiveengineering:reinforced_crate"),
  "immersiveengineering-garden-cloche-farm": () =>
    new Draft()
      .set(0, 0, 0, "immersiveengineering:cloche")
      .set(1, 0, 0, "immersiveengineering:fluid_pipe")
      .set(2, 0, 0, "immersiveengineering:fluid_pipe")
      .set(3, 0, 0, "immersiveengineering:fluid_pump")
      .line([3, 0, 1], [3, 0, 2], "immersiveengineering:fluid_pipe")
      .set(3, 0, 3, "cookingforblockheads:sink", f("north"))
      .set(-1, 0, 0, "immersiveengineering:reinforced_crate")
      .set(0, 0, -1, "immersiveengineering:connector_lv", f("south"))
      .set(4, 0, 0, "immersiveengineering:connector_lv", f("west"))
      .set(1, 0, -1, "minecraft:lever", { face: "floor", facing: "north", powered: "false" })
      .set(0, -1, 0, "minecraft:dirt"),
  "immersiveengineering-water-wheel-power": () =>
    new Draft()
      .set(0, 0, 0, "immersiveengineering:watermill", f("east"))
      .set(1, 0, 0, "immersiveengineering:watermill", f("east"))
      .set(2, 0, 0, "immersiveengineering:watermill", f("east"))
      .set(3, 0, 0, "immersiveengineering:dynamo", f("west"))
      .set(3, 1, 0, "immersiveengineering:connector_lv", f("down"))
      .set(6, 0, 0, "immersiveengineering:capacitor_lv")
      .set(6, 1, 0, "immersiveengineering:connector_lv", f("down"))
      .set(8, 1, 0, "immersiveengineering:connector_lv", f("down")),

  // --- Industrial Foregoing --------------------------------------------------------------------------
  "industrialforegoing-dissolution-line": () => {
    const d = new Draft().edges([0, 0, 0], [3, 1, 3], "minecraft:oak_fence");
    d.set(4, 0, 1, "industrialforegoing:mob_slaughter_factory", sf("west"));
    d.line([5, 0, 1], [7, 0, 1], "mekanism:basic_mechanical_pipe").set(
      8,
      0,
      1,
      "mekanism:basic_fluid_tank",
    );
    d.line([8, 1, 1], [8, 1, 3], "mekanism:basic_mechanical_pipe").set(
      8,
      0,
      4,
      "industrialforegoing:dissolution_chamber",
      sf("north"),
    );
    d.set(9, 0, 4, "mekanism:basic_fluid_tank").line(
      [4, -1, 1],
      [11, -1, 1],
      "mekanism:basic_universal_cable",
    );
    return d;
  },
  "industrialforegoing-ether-gas-wither-rig": () => {
    const d = laserRig("industrialforegoing:fluid_laser_base").set(
      0,
      0,
      6,
      "industrialforegoing:stasis_chamber",
    );
    d.set(0, 1, 6, "minecraft:soul_sand")
      .set(0, 2, 6, "minecraft:soul_sand")
      .set(-1, 2, 6, "minecraft:soul_sand")
      .set(1, 2, 6, "minecraft:soul_sand");
    for (const x of [-1, 0, 1])
      d.set(x, 3, 6, "minecraft:wither_skeleton_skull", { rotation: "0" });
    return d.set(2, 0, 0, "mekanism:basic_fluid_tank");
  },
  "industrialforegoingsouls-warden-soul-farm": () => {
    const d = laserRig("industrialforegoingsouls:soul_laser_base").set(
      0,
      0,
      6,
      "industrialforegoing:stasis_chamber",
    );
    d.line([1, 0, 0], [8, 0, 0], "industrialforegoingsouls:soul_network_pipe");
    d.line([8, 0, 1], [8, 0, 8], "industrialforegoingsouls:soul_network_pipe");
    return d
      .set(9, 0, 0, "industrialforegoingsouls:soul_surge")
      .set(9, 0, 8, "industrialforegoingsouls:soul_surge");
  },
  "industrialforegoing-mob-duplicator-farm": () => {
    // A closed room: the duplicator at one end, the crusher at the other.
    const d = new Draft().shell([0, 0, 0], [6, 3, 4], "minecraft:cobblestone");
    hollow(d, [1, 1, 1], [5, 2, 3]);
    d.fill([1, 3, 1], [5, 3, 3], "minecraft:tinted_glass");
    d.set(1, 1, 2, "industrialforegoing:mob_duplicator", f("east")).set(
      5,
      1,
      2,
      "industrialforegoing:mob_crusher",
      sf("west"),
    );
    d.line([7, 1, 2], [8, 1, 2], "pipez:energy_pipe").line(
      [7, 2, 2],
      [8, 2, 2],
      "pipez:fluid_pipe",
    );
    d.line([-1, 1, 2], [-2, 1, 2], "pipez:energy_pipe").line(
      [-1, 2, 2],
      [-2, 2, 2],
      "pipez:fluid_pipe",
    );
    return d.set(9, 1, 2, "minecraft:chest").set(6, 1, 5, "minecraft:chest");
  },
  "industrialforegoing-biofuel-power-line": () =>
    new Draft()
      .set(0, 0, 0, "industrialforegoing:bioreactor", sf("east"))
      .set(2, 0, 0, "industrialforegoing:biofuel_generator", sf("west"))
      .fill([-4, -1, -1], [-2, -1, 1], "minecraft:dirt")
      .fill([-4, 0, -1], [-2, 0, 1], "minecraft:oak_sapling", { stage: "0" }),
  "industrialforegoing-latex-plastic-line": () => {
    const d = new Draft().line([0, 0, 1], [0, 3, 1], "minecraft:oak_log", axis("y"));
    d.set(1, 0, 1, "industrialforegoing:fluid_extractor", sf("west"));
    d.set(3, 0, 1, "industrialforegoing:latex_processing_unit", sf("north"));
    return d
      .set(5, 0, 1, "industrialforegoing:pitiful_generator", sf("north"))
      .set(6, 0, 1, "minecraft:furnace", f("north"));
  },

  // --- Hostile Neural Networks -----------------------------------------------------------------------
  "hostilenetworks-boss-prediction-farm": () => {
    const d = new Draft();
    for (const x of [0, 3]) {
      d.set(x, 1, 0, "minecraft:hopper", { facing: "down" }).set(
        x,
        0,
        0,
        "hostilenetworks:sim_chamber",
        f("south"),
      );
      d.set(x + 1, 0, 0, "hostilenetworks:loot_fabricator", f("south"));
    }
    return d
      .set(0, 2, 0, "minecraft:chest")
      .set(3, 2, 0, "minecraft:chest")
      .set(1, -1, 0, "minecraft:hopper", { facing: "down" })
      .set(4, -1, 0, "minecraft:hopper", { facing: "down" })
      .set(2, -2, 0, "minecraft:chest");
  },
  "hostilenetworks-mob-loot-line": () =>
    new Draft()
      .set(0, 1, 0, "minecraft:chest")
      .set(0, 0, 0, "hostilenetworks:sim_chamber", f("south"))
      .line([1, 0, 0], [2, 0, 0], "pipez:item_pipe")
      .set(3, 0, 0, "hostilenetworks:loot_fabricator", f("south"))
      .set(3, -1, 0, "minecraft:hopper", { facing: "down" })
      .set(3, -2, 0, "minecraft:chest")
      .set(0, -1, 0, "minecraft:hopper", { facing: "down" })
      .set(0, -2, 0, "minecraft:chest")
      .line([4, 0, 0], [5, 0, 0], "pipez:item_pipe"),

  // --- Integrated Dynamics ---------------------------------------------------------------------------
  "integrateddynamics-starter-menril-station": () =>
    new Draft()
      .set(0, 1, 0, "integrateddynamics:squeezer")
      .set(0, 0, 0, "integrateddynamics:drying_basin")
      .set(1, 1, 0, "minecraft:lever", { face: "wall", facing: "east", powered: "false" }),
  "integrateddynamics-mechanical-menril-line": () =>
    new Draft()
      .set(0, 2, 0, "minecraft:chest")
      .set(0, 1, 0, "minecraft:hopper", { facing: "down" })
      .set(0, 0, 0, "integrateddynamics:mechanical_squeezer")
      .set(1, 0, 0, "integrateddynamics:mechanical_drying_basin")
      .set(1, -1, 0, "minecraft:hopper", { facing: "down" })
      .set(1, -2, 0, "minecraft:chest")
      .set(0, 0, 1, "integrateddynamics:coal_generator", f("south"))
      .set(1, 0, 1, "integrateddynamics:coal_generator", f("south")),

  // --- Single machines --------------------------------------------------------------------------------
  "ironfurnaces-auto-smelter": () =>
    new Draft()
      .set(0, 1, 0, "minecraft:chest")
      .set(0, 0, 0, "ironfurnaces:iron_furnace", f("south"))
      .set(1, 0, 0, "minecraft:chest")
      .set(0, -1, 0, "minecraft:chest"),
  "generatorgalore-starter-power": () =>
    new Draft()
      .set(0, 1, 0, "minecraft:chest")
      .set(0, 0, 0, "minecraft:hopper", { facing: "down" })
      .set(0, -1, 0, "generatorgalore:copper_generator", f("south"))
      .line([1, -1, 0], [8, -1, 0], "pipez:energy_pipe"),

  // --- Just Dire Things ------------------------------------------------------------------------------
  "justdirethings-goo-conversion-station": () =>
    new Draft()
      .set(0, 0, 0, "justdirethings:gooblock_tier1")
      .set(0, 1, 0, "justdirethings:blockplacert1", f("down"))
      .set(-1, 0, 0, "justdirethings:blockbreakert1", f("east"))
      .set(1, 0, 0, "justdirethings:clickert1", f("west"))
      .set(0, 0, -1, "justdirethings:sensort1", f("south"))
      .set(0, 2, 0, "minecraft:hopper", { facing: "down" })
      .set(0, 3, 0, "minecraft:chest")
      .set(-2, 0, 0, "justdirethings:itemcollector")
      .set(-2, -1, 0, "minecraft:chest"),
  "justdirethings-paradox-duplicator": () =>
    new Draft()
      .set(0, 0, 0, "justdirethings:paradoxmachine", f("east"))
      .set(2, 0, 0, "justdirethings:blockbreakert2", f("west"))
      .set(2, 1, 0, "justdirethings:itemcollector")
      .set(2, 2, 0, "minecraft:chest")
      .line([-1, 0, 0], [-4, 0, 0], "mekanism:basic_mechanical_pipe")
      .set(-5, 0, 0, "mekanism:basic_fluid_tank")
      .set(0, 0, 1, "minecraft:lever", { face: "wall", facing: "south", powered: "false" }),
  "justdirethings-refined-fuel-power": () =>
    new Draft()
      .set(0, 0, 0, "justdirethings:gooblock_tier2")
      .set(0, 1, 0, "justdirethings:fluidplacert1", f("down"))
      .set(1, 0, 0, "justdirethings:clickert1", f("west"))
      .set(-1, 0, 0, "justdirethings:droppert1", f("east"))
      .set(0, 0, -1, "justdirethings:sensort1", f("south"))
      .set(0, 0, 1, "justdirethings:fluidcollectort1", f("north"))
      .line([0, 0, 2], [0, 0, 5], "mekanism:basic_mechanical_pipe")
      .set(0, 0, 6, "mekanism:basic_fluid_tank")
      .set(1, 0, 6, "justdirethings:generatorfluidt1")
      .set(2, 0, 6, "justdirethings:energytransmitter")
      .fill([-1, -1, -1], [1, -1, 0], "minecraft:cobblestone")
      .clear(-1, -1, 0)
      .clear(1, -1, 0),
  "justdirethings-time-crystal-farm": () => {
    const d = new Draft().set(0, 0, 0, "justdirethings:gooblock_tier4");
    for (let i = 0; i < 6; i++) d.set(-3 + i, 2, 2, "justdirethings:blockswappert1", f("down"));
    [-2, 0, 2].forEach((x) => d.set(x, 0, -1, "justdirethings:sensort1", f("south")));
    return d
      .set(0, 1, 0, "justdirethings:blockbreakert2", f("down"))
      .set(1, 0, 0, "justdirethings:itemcollector")
      .set(1, -1, 0, "minecraft:chest");
  },

  // --- Mekanism multiblocks --------------------------------------------------------------------------
  "mekanism-fission-reactor-failsafe": () => {
    const d = new Draft().shell([0, 0, 0], [2, 3, 2], "mekanismgenerators:fission_reactor_casing");
    d.set(1, 1, 1, "mekanismgenerators:fission_fuel_assembly").set(
      1,
      2,
      1,
      "mekanismgenerators:control_rod_assembly",
    );
    d.set(0, 1, 1, "mekanismgenerators:fission_reactor_port").set(
      2,
      1,
      1,
      "mekanismgenerators:fission_reactor_port",
    );
    d.set(1, 1, 0, "mekanismgenerators:fission_reactor_port").set(
      1,
      1,
      2,
      "mekanismgenerators:fission_reactor_port",
    );
    d.set(0, 2, 1, "mekanismgenerators:fission_reactor_logic_adapter").set(
      2,
      2,
      1,
      "mekanismgenerators:fission_reactor_logic_adapter",
    );
    d.set(-1, 2, 1, "minecraft:redstone_torch")
      .set(3, 2, 1, "minecraft:repeater", { facing: "west", delay: "1" })
      .set(4, 2, 1, "minecraft:repeater", { facing: "west", delay: "1" });
    d.line([-1, 1, 1], [-4, 1, 1], "mekanism:ultimate_mechanical_pipe").set(
      -5,
      1,
      1,
      "cookingforblockheads:sink",
      f("east"),
    );
    d.line([1, 1, -1], [1, 1, -4], "mekanism:ultimate_pressurized_tube");
    d.fill([0, 0, -5], [1, 0, -6], "mekanism:radioactive_waste_barrel");
    return d.line([3, 1, 1], [6, 1, 1], "mekanism:ultimate_mechanical_pipe");
  },
  "mekanism-fusion-reactor-ignition": () => {
    const d = new Draft();
    // A 5 by 5 by 5 reactor without its edges: each face is a 3 by 3 plate.
    for (const [a, b] of [
      [
        [1, 0, 1],
        [3, 0, 3],
      ],
      [
        [1, 4, 1],
        [3, 4, 3],
      ],
      [
        [0, 1, 1],
        [0, 3, 3],
      ],
      [
        [4, 1, 1],
        [4, 3, 3],
      ],
      [
        [1, 1, 0],
        [3, 3, 0],
      ],
      [
        [1, 1, 4],
        [3, 3, 4],
      ],
    ] as const)
      d.fill(
        [...a] as [number, number, number],
        [...b] as [number, number, number],
        "mekanismgenerators:fusion_reactor_frame",
      );
    for (const [x, z] of [
      [2, 0],
      [2, 4],
      [0, 2],
      [4, 2],
    ] as const) {
      d.set(x, 2, z, "mekanismgenerators:reactor_glass");
      d.set(x, 1, z, "mekanismgenerators:reactor_glass");
      d.set(x, 3, z, "mekanismgenerators:reactor_glass");
    }
    d.set(2, 4, 2, "mekanismgenerators:fusion_reactor_controller");
    d.set(1, 1, 0, "mekanismgenerators:fusion_reactor_port")
      .set(3, 1, 0, "mekanismgenerators:fusion_reactor_port")
      .set(1, 1, 4, "mekanismgenerators:fusion_reactor_port");
    d.set(4, 2, 2, "mekanismgenerators:laser_focus_matrix");
    d.set(6, 2, 2, "mekanism:laser_amplifier");
    for (const z of [1, 2, 3]) d.set(8, 2, z, "mekanism:laser", f("west"));
    d.set(8, 3, 2, "mekanism:laser", f("west"));
    d.line([1, 1, -1], [1, 1, -4], "mekanism:ultimate_pressurized_tube").set(
      1,
      1,
      -5,
      "mekanism:chemical_infuser",
      f("south"),
    );
    d.line([9, 2, 1], [9, 2, 6], "mekanism:ultimate_universal_cable");
    return d.set(2, 5, 2, "minecraft:lever", { face: "floor", facing: "north", powered: "false" });
  },
  "mekanism-industrial-steam-turbine": () => {
    const d = new Draft();
    // A 5 by 5 by 6 shell: casing on the edges and the floor, glass on the walls, vents on top.
    d.shell([0, 0, 0], [4, 5, 4], "mekanism:structural_glass");
    d.edges([0, 0, 0], [4, 5, 4], "mekanismgenerators:turbine_casing");
    d.fill([1, 0, 1], [3, 0, 3], "mekanismgenerators:turbine_casing");
    d.fill([1, 5, 1], [3, 5, 3], "mekanismgenerators:turbine_vent");
    d.set(0, 1, 2, "mekanismgenerators:turbine_valve").set(
      4,
      1,
      2,
      "mekanismgenerators:turbine_valve",
    );
    // Inside: the rotor, the complex with its dispersers, then the coil and the condensers.
    d.line([2, 1, 2], [2, 2, 2], "mekanismgenerators:turbine_rotor");
    d.fill([1, 3, 1], [3, 3, 3], "mekanism:pressure_disperser").set(
      2,
      3,
      2,
      "mekanismgenerators:rotational_complex",
    );
    d.fill([1, 4, 1], [3, 4, 3], "mekanismgenerators:saturating_condenser").set(
      2,
      4,
      2,
      "mekanismgenerators:electromagnetic_coil",
    );
    d.line([-1, 1, 2], [-8, 1, 2], "mekanism:ultimate_pressurized_tube");
    d.line([5, 1, 2], [12, 1, 2], "mekanism:ultimate_universal_cable");
    return d.line([5, 1, 3], [12, 1, 3], "mekanism:ultimate_mechanical_pipe");
  },
  "mekanism-thermal-evaporation-plant": () => {
    const d = new Draft().fill([0, 0, 0], [3, 0, 3], "mekanism:thermal_evaporation_block");
    d.shell([0, 1, 0], [3, 2, 3], "mekanism:thermal_evaporation_block");
    hollow(d, [1, 1, 1], [2, 2, 2]);
    d.set(1, 1, 0, "mekanism:thermal_evaporation_controller", f("north"));
    d.set(0, 1, 2, "mekanism:thermal_evaporation_valve")
      .set(3, 1, 2, "mekanism:thermal_evaporation_valve")
      .set(2, 0, 3, "mekanism:thermal_evaporation_valve");
    d.line([-1, 1, 2], [-3, 1, 2], "mekanism:basic_mechanical_pipe").set(
      -4,
      1,
      2,
      "mekanism:electric_pump",
      f("east"),
    );
    d.line([4, 1, 2], [6, 1, 2], "mekanism:basic_mechanical_pipe").set(
      7,
      1,
      2,
      "mekanism:basic_fluid_tank",
    );
    d.line([2, -1, 3], [2, -1, 4], "mekanism:basic_thermodynamic_conductor").set(
      2,
      -1,
      5,
      "mekanism:resistive_heater",
      f("north"),
    );
    return d.line([3, -1, 5], [6, -1, 5], "mekanism:basic_universal_cable");
  },

  // --- Mystical Agriculture --------------------------------------------------------------------------
  "mysticalagriculture-infusion-altar": () => {
    const d = new Draft().set(0, 0, 0, "mysticalagriculture:infusion_altar");
    ring8(d, 0, 0, 0, 3, "mysticalagriculture:infusion_pedestal");
    return d
      .set(1, 0, 1, "minecraft:stone_button", { face: "floor", facing: "north", powered: "false" })
      .set(5, 0, 0, "minecraft:chest");
  },
  "mysticalagriculture-awakening-altar": () => {
    const d = new Draft().set(0, 0, 0, "mysticalagriculture:awakening_altar");
    cross4(d, 0, 0, 0, 3, "mysticalagriculture:awakening_pedestal");
    for (const [x, z] of [
      [-2, -2],
      [2, -2],
      [2, 2],
      [-2, 2],
    ] as const)
      d.set(x, 0, z, "mysticalagriculture:essence_vessel");
    return d
      .set(1, 0, 1, "minecraft:stone_button", { face: "floor", facing: "north", powered: "false" })
      .set(5, 0, 0, "minecraft:chest");
  },
  "mysticalagriculture-harvester-essence-farm": () => {
    const d = new Draft()
      .fill([0, -1, 0], [2, -1, 2], "mysticalagriculture:inferium_growth_accelerator")
      .fill([0, 0, 0], [2, 0, 2], "mysticalagriculture:inferium_farmland", { moisture: "7" })
      .fill([0, 1, 0], [2, 1, 2], {
        block: "mysticalagriculture:inferium_crop",
        props: { age: "7" },
        item: "mysticalagriculture:inferium_seeds",
      });
    return d
      .set(3, 1, 1, "mysticalagriculture:harvester", f("west"))
      .set(4, 1, 1, "minecraft:hopper", { facing: "down" })
      .set(4, 0, 1, "minecraft:chest");
  },

  // --- Power and processing on their own ------------------------------------------------------------
  "powah-energizing-station": () => {
    const d = new Draft().set(0, 0, 0, "powah:energizing_orb", f("up"));
    for (const [x, z] of [
      [-2, -2],
      [2, -2],
      [2, 2],
      [-2, 2],
    ] as const)
      d.set(x, 1, z, "powah:energizing_rod_basic", f("down"));
    d.line([-2, 0, -2], [-2, 0, 2], "powah:energy_cable_basic").line(
      [2, 0, -2],
      [2, 0, 2],
      "powah:energy_cable_basic",
    );
    d.line([-1, 0, 2], [1, 0, 2], "powah:energy_cable_basic").clear(0, 0, 2);
    return d.set(0, 0, 3, "minecraft:chest");
  },
  "productivemetalworks-starter-foundry": () => {
    const d = new Draft().fill([0, 0, 0], [2, 0, 2], "productivemetalworks:liquid_heating_coil");
    for (let y = 1; y <= 3; y++)
      d.shell([0, y, 0], [2, y, 2], "productivemetalworks:black_fire_bricks").clear(1, y, 1);
    d.set(1, 1, 0, "productivemetalworks:black_foundry_controller", f("north"));
    d.set(1, 2, 0, "productivemetalworks:black_foundry_tank");
    d.set(0, 1, 1, "productivemetalworks:black_foundry_drain", f("west")).set(
      2,
      1,
      1,
      "productivemetalworks:black_foundry_drain",
      f("east"),
    );
    d.set(-1, 1, 1, "productivemetalworks:foundry_tap", f("west")).set(
      3,
      1,
      1,
      "productivemetalworks:foundry_tap",
      f("east"),
    );
    return d
      .set(-1, 0, 1, "productivemetalworks:casting_table")
      .set(3, 0, 1, "productivemetalworks:casting_basin");
  },
  "productivemetalworks-electric-foundry": () =>
    new Draft()
      .fill([0, 0, 0], [2, 0, 2], "productivemetalworks:powered_heating_coil")
      .set(3, 0, 1, "productivemetalworks:black_foundry_capacitor"),
  "silentgear-starlight-charger": () => {
    const d = new Draft().fill([0, 0, 0], [6, 0, 6], "minecraft:stone_bricks");
    for (const [x, z] of [
      [0, 0],
      [6, 0],
      [6, 6],
      [0, 6],
    ] as const)
      d.line([x, 1, z], [x, 2, z], "minecraft:stone_bricks").set(
        x,
        3,
        z,
        "silentgear:crimson_steel_block",
      );
    return d.set(3, 1, 3, "silentgear:starlight_charger");
  },
  "rangedpumps-nether-lava-pump": () =>
    new Draft()
      .fill([-1, -3, -1], [1, -2, 1], lava)
      .set(0, 0, 0, "rangedpumps:pump")
      .set(-1, 0, 0, "mekanism:basic_energy_cube")
      .line([1, 0, 0], [4, 0, 0], "pipez:fluid_pipe")
      .set(5, 0, 0, "mekanism:basic_fluid_tank"),

  // --- Productive Bees and Trees ---------------------------------------------------------------------
  "productivebees-simulated-beehive": () =>
    new Draft()
      .set(0, 0, 0, "productivebees:advanced_oak_beehive", f("south"))
      .set(0, 1, 0, "productivebees:expansion_box_oak", f("south"))
      .set(1, 0, 0, "productivebees:feeder")
      .set(0, -1, 0, "minecraft:hopper", { facing: "down" })
      .set(0, -2, 0, "minecraft:chest"),
  "productivebees-starry-bee-shard-farm": () =>
    new Draft()
      .set(0, 0, 0, "productivebees:advanced_oak_beehive", f("south"))
      .set(0, 1, 0, "productivebees:expansion_box_oak", f("south"))
      .set(1, 0, 0, "productivebees:feeder")
      .set(2, 0, 0, "allthetweaks:atm_star_block")
      .set(0, -1, 0, "minecraft:hopper", { facing: "down" })
      .set(0, -2, 0, "minecraft:chest"),
  "productivefarming-bee-mutation-enclosure": () => {
    // A glass room over a farmland floor watered from the middle, the hive hanging over the crops.
    const d = new Draft().shell([0, 0, 0], [4, 3, 4], "minecraft:glass");
    hollow(d, [1, 1, 1], [3, 2, 3]);
    d.fill([1, 0, 1], [3, 0, 3], "minecraft:farmland", { moisture: "7" }).set(2, 0, 2, water);
    d.set(2, 2, 2, "minecraft:beehive", f("south", { honey_level: "0" }));
    d.set(2, 1, 0, "minecraft:oak_door", {
      facing: "north",
      half: "lower",
      hinge: "left",
      open: "false",
    });
    return d.set(2, 2, 0, "minecraft:oak_door", {
      facing: "north",
      half: "upper",
      hinge: "left",
      open: "false",
    });
  },
  "productivetrees-pollination-orchard": () => {
    const d = new Draft().shell([0, 0, 0], [5, 4, 5], "minecraft:glass");
    hollow(d, [1, 1, 1], [4, 3, 4]);
    d.fill([1, 0, 1], [4, 0, 4], "minecraft:dirt");
    d.set(1, 1, 1, "minecraft:oak_sapling", { stage: "0" }).set(4, 1, 4, "minecraft:oak_sapling", {
      stage: "0",
    });
    return d
      .set(1, 1, 4, "productivebees:advanced_oak_beehive", f("east"))
      .set(1, 2, 4, "productivebees:expansion_box_oak", f("east"));
  },

  // --- Pylons ----------------------------------------------------------------------------------------
  "pylons-harvester-crop-farm": () => {
    const d = new Draft().fill([-4, -1, -4], [4, -1, 4], "minecraft:dirt");
    d.set(0, -1, 0, "minecraft:chest").set(0, 0, 0, "pylons:harvester_pylon");
    for (const [x, z] of [
      [-4, -4],
      [4, -4],
      [4, 4],
      [-4, 4],
    ] as const)
      d.set(x, 0, z, "minecraft:torch");
    return d;
  },
};

/** A mob room: cobblestone shell, tinted glass roof, the spawner inside, a fan and a saw, a hopper under them. */
function spawnerRoom(spawner: string): Draft {
  const d = new Draft().shell([0, 0, 0], [4, 3, 4], "minecraft:cobblestone");
  hollow(d, [1, 1, 1], [3, 2, 3]);
  d.fill([0, 3, 0], [3, 3, 3], "minecraft:tinted_glass");
  d.set(2, 2, 2, spawner);
  d.set(1, 1, 2, "mob_grinding_utils:fan", f("east"));
  d.set(3, 1, 2, "mob_grinding_utils:saw", f("west"));
  d.set(3, 0, 2, "mob_grinding_utils:absorption_hopper");
  d.set(3, -1, 2, "minecraft:chest").set(5, 0, 2, "minecraft:chest");
  d.set(0, 1, 1, "minecraft:lever", { face: "wall", facing: "west", powered: "false" });
  d.set(0, 1, 3, "minecraft:lever", { face: "wall", facing: "west", powered: "false" });
  return d.set(4, 1, 1, "minecraft:lever", { face: "wall", facing: "east", powered: "false" });
}

/** Empties a box: the inside of a room. */
function hollow(d: Draft, a: [number, number, number], b: [number, number, number]) {
  for (let y = a[1]; y <= b[1]; y++)
    for (let z = a[2]; z <= b[2]; z++) for (let x = a[0]; x <= b[0]; x++) d.clear(x, y, z);
  return d;
}

/** A Cobblemon pasture: two blocks high. */
function pasture(x: number, y: number, z: number): Draft {
  return new Draft()
    .set(x, y, z, "cobblemon:pasture", f("south", { part: "bottom", on: "true" }))
    .set(x, y + 1, z, "cobblemon:pasture", f("south", { part: "top", on: "true" }));
}

/** A laser base with four laser drills around it, aimed at it. */
function laserRig(base: string): Draft {
  const d = new Draft().set(0, 0, 0, base);
  for (const [x, z] of [
    [-2, -2],
    [2, -2],
    [2, 2],
    [-2, 2],
  ] as const)
    d.set(x, 2, z, "industrialforegoing:laser_drill", f("down"));
  return d;
}

/** The keys with a drawn model. */
export const MODEL_KEYS = Object.keys(M);

/** A build's drawn model, or null when it has none. */
export function modelFor(key: string): Structure | null {
  const make = M[key];
  return make ? make().structure() : null;
}

// --- Any other build: its machines in a row ------------------------------------------------------------

const CONNECTOR = /cable|pipe|tube|transporter|conductor|conduit|duct|wire/;
const isConnector = (id: string) => CONNECTOR.test(id.split(":")[1] ?? id);
const ENDS = new Set([
  "minecraft:chest",
  "minecraft:barrel",
  "minecraft:hopper",
  "minecraft:trapped_chest",
]);

/**
 * A model from a build's parts alone: its machines in a row facing south, a block apart; its cables,
 * pipes and tubes in lines behind them; chests and barrels at the ends, hoppers over the first machine.
 * Only parts that are blocks (`isBlock`) are placed, each as many times as the build says (a part over
 * 16 is placed 16 times). Null when the build has no machine that is a block.
 */
export function autoModel(
  parts: { item: string; count: number }[],
  isBlock: (id: string) => boolean,
): Structure | null {
  const placed = parts.filter((p) => isBlock(p.item) && p.count > 0);
  const machines = placed.filter((p) => !isConnector(p.item) && !ENDS.has(p.item));
  if (!machines.length) return null;
  const d = new Draft();
  let x = 0;
  for (const m of machines)
    for (let i = 0; i < Math.min(m.count, 16); i++) {
      d.set(x, 0, 0, m.item);
      x += 2;
    }
  const width = x - 1;
  let z = 1;
  for (const c of placed.filter((p) => isConnector(p.item))) {
    d.line([0, 0, z], [Math.min(Math.min(c.count, 16), width) - 1, 0, z], c.item);
    z++;
  }
  let end = -2;
  for (const e of placed.filter((p) => ENDS.has(p.item)))
    for (let i = 0; i < Math.min(e.count, 4); i++) {
      if (e.item === "minecraft:hopper") d.set(i * 2, 1, 0, "minecraft:hopper", { facing: "down" });
      else {
        d.set(end, 0, 0, e.item);
        end = end < 0 ? width + 1 : end + 1;
      }
    }
  return d.structure();
}
