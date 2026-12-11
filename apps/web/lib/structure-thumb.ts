// A build's picture for the gallery (5.17.1): its 3D model drawn as a small isometric SVG on the server,
// so a card shows the build itself without loading three.js. Blocks are cubes, coloured by what they
// are made of; only the faces you can see are drawn, back to front. Big models are drawn coarser.
import type { Structure } from "@questline/minecraft";

type Hsl = [number, number, number];

/** What a block is made of, by the words in its id, first match wins. */
const MATERIALS: [RegExp, Hsl][] = [
  [/glass|pane/, [190, 35, 72]],
  [/water/, [210, 60, 50]],
  [/lava|magma|fire/, [20, 85, 52]],
  [/leaves|grass|crop|wheat|carrot|potato|sapling|vine|moss|kelp|cactus|bamboo/, [100, 38, 42]],
  [
    /log|wood|plank|stair|fence|door|chest|barrel|crafting|bookshelf|ladder|sign|trapdoor/,
    [30, 38, 40],
  ],
  [/dirt|farmland|mud|soul_soil|podzol|mycelium/, [28, 30, 30]],
  [/sand(?!stone)|gravel/, [45, 35, 66]],
  [/sandstone|terracotta|clay/, [35, 40, 58]],
  [/brick|nether_bricks/, [8, 40, 40]],
  [/redstone|repeater|comparator|observer|tnt/, [0, 65, 44]],
  [/gold|honey|glowstone/, [48, 75, 55]],
  [/copper/, [22, 55, 48]],
  [/diamond|prismarine/, [175, 50, 58]],
  [/emerald|slime/, [140, 50, 45]],
  [/obsidian|crying/, [265, 35, 18]],
  [/quartz|snow|wool|white|calcite|bone/, [40, 15, 85]],
  [/netherrack|crimson|nylium/, [355, 40, 34]],
  [/warped/, [175, 40, 34]],
  [/purpur|amethyst|end_/, [285, 30, 60]],
  [
    /iron|steel|machine|casing|chamber|smelter|furnace|cube|generator|cell|tank|pipe|cable|conduit|transporter|hopper|anvil|rail|piston/,
    [210, 12, 55],
  ],
  [
    /stone|cobble|andesite|diorite|granite|tuff|deepslate|basalt|blackstone|ore|smooth|slab|wall/,
    [90, 4, 50],
  ],
];

/** A cube's colour: its material's, else a quiet colour of its own, the same every time. */
export function materialOf(block: string): Hsl {
  const id = block.includes(":") ? block.slice(block.indexOf(":") + 1) : block;
  for (const [re, c] of MATERIALS) if (re.test(id)) return c;
  let h = 0;
  for (const ch of block) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return [h % 360, 22, 48];
}

const SHADE = { top: 1.12, east: 0.72, south: 0.88 } as const;
const MAX_FACES = 9000;

const r2 = (n: number) => Math.round(n * 100) / 100;

/**
 * The SVG: cells of `step` blocks a side (1 when the model is small), each a cube where the cell has a
 * block. Returns the SVG and the step it used.
 */
export function structureThumb(s: Pick<Structure, "size" | "palette" | "blocks">, cells = 26) {
  let step = Math.max(1, Math.ceil(Math.max(...s.size) / cells));
  for (;;) {
    const svg = draw(s, step);
    if (svg) return { svg, step };
    step++;
  }
}

function draw(s: Pick<Structure, "size" | "palette" | "blocks">, step: number): string | null {
  const [sx, sy, sz] = s.size.map((n) => Math.ceil(n / step)) as [number, number, number];
  const at = new Map<number, number>();
  const key = (x: number, y: number, z: number) => x + sx * (z + sz * y);
  for (const [x, y, z, p] of s.blocks) {
    const k = key(Math.floor(x / step), Math.floor(y / step), Math.floor(z / step));
    if (!at.has(k)) at.set(k, p);
  }
  const filled = (x: number, y: number, z: number) =>
    x >= 0 && y >= 0 && z >= 0 && x < sx && y < sy && z < sz && at.has(key(x, y, z));

  type Face = { pts: [number, number][]; fill: string };
  const faces: Face[] = [];
  const P = (a: number, b: number, c: number): [number, number] => [a - c, (a + c) / 2 - b];
  const tone = ([h, sat, l]: Hsl, k: number) =>
    `hsl(${h} ${sat}% ${Math.min(92, Math.round(l * k))}%)`;
  // Back to front: a cube further back is drawn before the ones in front of it.
  const cubes = [...at.entries()]
    .map(([k, p]) => {
      const x = k % sx;
      const z = Math.floor(k / sx) % sz;
      const y = Math.floor(k / (sx * sz));
      return { x, y, z, p };
    })
    .sort((a, b) => a.x + a.y + a.z - (b.x + b.y + b.z) || a.y - b.y);
  for (const { x, y, z, p } of cubes) {
    const c = materialOf(s.palette[p]?.block ?? "minecraft:stone");
    if (!filled(x, y + 1, z))
      faces.push({
        pts: [P(x, y + 1, z), P(x + 1, y + 1, z), P(x + 1, y + 1, z + 1), P(x, y + 1, z + 1)],
        fill: tone(c, SHADE.top),
      });
    if (!filled(x + 1, y, z))
      faces.push({
        pts: [P(x + 1, y, z), P(x + 1, y + 1, z), P(x + 1, y + 1, z + 1), P(x + 1, y, z + 1)],
        fill: tone(c, SHADE.east),
      });
    if (!filled(x, y, z + 1))
      faces.push({
        pts: [P(x, y, z + 1), P(x + 1, y, z + 1), P(x + 1, y + 1, z + 1), P(x, y + 1, z + 1)],
        fill: tone(c, SHADE.south),
      });
    if (faces.length > MAX_FACES) return null;
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const f of faces)
    for (const [px, py] of f.pts) {
      minX = Math.min(minX, px);
      maxX = Math.max(maxX, px);
      minY = Math.min(minY, py);
      maxY = Math.max(maxY, py);
    }
  if (!faces.length) {
    minX = minY = 0;
    maxX = maxY = 1;
  }
  const pad = 0.5;
  const vb = [minX - pad, minY - pad, maxX - minX + 2 * pad, maxY - minY + 2 * pad].map(r2);
  // Faces of one colour in a row share a path: fewer elements, the same order.
  const paths: string[] = [];
  let run: Face[] = [];
  const flush = () => {
    if (!run.length) return;
    const d = run.map((f) => `M${f.pts.map(([a, b]) => `${r2(a)} ${r2(b)}`).join("L")}Z`).join("");
    paths.push(`<path fill="${run[0]!.fill}" d="${d}"/>`);
    run = [];
  };
  for (const f of faces) {
    if (run.length && run[0]!.fill !== f.fill) flush();
    run.push(f);
  }
  flush();
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb.join(" ")}" preserveAspectRatio="xMidYMid meet">` +
    `<g stroke="rgba(0,0,0,0.28)" stroke-width="${r2(0.03 * Math.max(1, step / 2))}" stroke-linejoin="round">${paths.join("")}</g></svg>`
  );
}
