# Structure format (5.11)

How Questline stores a build's blocks in 3D. The website, the runner and Questline Link share it; `structure.ts` in `@questline/minecraft` checks it (`checkStructure`), and `Capture.java` in the mod writes it.

```json
{
  "format": 1,
  "size": [5, 3, 4],
  "palette": [
    { "block": "minecraft:cobblestone" },
    { "block": "minecraft:furnace", "props": { "facing": "south", "lit": "false" } }
  ],
  "blocks": [
    [0, 0, 0, 0],
    [2, 1, 3, 1]
  ]
}
```

- **size**: `[x, y, z]`, each from 1 to 64. x runs east, y up, z south, from the build's lowest north-west corner, as in Minecraft.
- **palette**: the block states used. `block` is a block id (`namespace:path`). `props` holds the blockstate's properties as Minecraft writes them, lower-case (at most 16).
- **blocks**: one entry per block that is not air: `[x, y, z, palette index]`. At most 32,768. No position twice.
- **palette `item`** (optional, 5.11.2): the item a palette entry stands for, when not the block's own. AE2's cables, buses, terminals and planes are parts inside one block, `ae2:cable_bus`: the library draws each as that block with `item` naming the part, so the materials count the part.
- **credit** (optional, 5.11.2): `{ by, work, licence, url }` (an https link), for a structure taken from someone else's open-source project. The page shows it for the library's own models only; an owner's upload drops it.

Questline tidies what it receives: air (air, cave air, void air, structure void) is dropped, each state is kept once in the palette, the size shrinks to the blocks, and the blocks are sorted bottom layer first (y, then z, then x). Anything else is turned down with a reason.

## Where structures come from

- **A structure file** (`.nbt`, gzip or not), as a structure block saves it: `size`, `palette` (or the first of `palettes`) and `blocks` with `pos` and `state`. Block entities and entities are ignored. Uploaded by the owner on a build's page, up to 1 MB.
- **A capture** from Questline Link: `/ql capture pos1`, `/ql capture pos2`, then `/ql capture <build key>` (operators). It sends the format above with two more fields, `build` (the library build's key) and `player` (who captured it), gzip to `POST /api/minecraft/structure` with the server's token. Only a server token of the owner's account is taken.

Either way the structure waits on the owner's account (`StructureUpload`) until the runner's next look checks it again and writes it as the build's `PackStructure`, shared with every account. A newer one for the same build replaces it.

- **The library's own** (5.11.2, `library:import`), for every build without one of the above:
  - `library`: a real build from an open-source project (`packages/adapters/minecraft/src/library/found/`, with its credit and licence). It was cleaned of ponder floors and creative blocks.
  - `generated`: drawn by Questline in code (`library/models.ts`, `library/classics.ts`), or the build's machines in a row with their cables.
  - An upload or a capture always wins over these, and running the import again never replaces one.

- **The AI's** (5.12, `ai`): for every build but a real one and the owner's own (no model, its machines in a row, or another model Questline drew; owner's choice, 5.15.1), the runner's `structure` job draws one as shapes over a short palette (`ai-structure.ts` in `@questline/minecraft`):

  ```json
  {
    "palette": [
      { "block": "minecraft:stone" },
      { "block": "minecraft:furnace", "props": { "facing": "south" } }
    ],
    "shapes": [
      { "shape": "box", "from": [0, 0, 0], "to": [2, 0, 2], "use": 0 },
      { "shape": "block", "from": [1, 1, 1], "use": 1 }
    ],
    "about": "A stone floor with the furnace in the middle, facing south."
  }
  ```

  `block` places one block at `from`; `line` is a row along one axis; `box` fills; `shell` is the six faces; `edges` the twelve edges. Shapes apply in order; air carves. Questline turns them into this format and keeps the drawing only when every block is one the pack's files have and none is a creative or admin block, each property takes a value the block's blockstate file uses, every machine of the build is placed, and it fits 64 blocks a side and 32,768 blocks (at most 200 shapes, 48 palette entries). It then waits on the owner's account as a proposal, answered on the build's page; accepted, it is published with the source `ai`. An upload or a capture wins over it, and the library's import never replaces it.

## How blocks look

The viewer draws each block from the pack's own files, read at import (`block-files.ts`): the blockstate variant that matches the state's properties, turned as it says, and its model's texture on each face. Every block is one box (the union of its model's elements), or two crossed planes for plants, so stairs and fences look like full or post-sized blocks. Animated textures show their first frame. Grass, leaves and water take a plains biome's tint. A block with no look or texture is a plain colour of its own.
