import { describe, expect, it } from "vitest";
import { findScreen, preparePhoto, prepareScreenshot } from "./prepare-screen";

/** An RGBA image filled by `colour(x, y)`. */
function image(w: number, h: number, colour: (x: number, y: number) => [number, number, number]) {
  const px = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const [r, g, b] = colour(x, y);
      px.set([r, g, b, 255], (y * w + x) * 4);
    }
  }
  return px;
}
const at = (px: Uint8ClampedArray, w: number, x: number, y: number) => px[(y * w + x) * 4]!;

describe("findScreen", () => {
  it("finds a bright TV in a dark room, with a little room around it", () => {
    const inside = (x: number, y: number) => x >= 60 && x < 260 && y >= 50 && y < 190;
    const photo = image(320, 240, (x, y) => (inside(x, y) ? [240, 200, 240] : [50, 30, 70]));
    const r = findScreen(photo, 320, 240)!;
    expect(r.x).toBeCloseTo(56 / 320, 2);
    expect(r.y).toBeCloseTo(46 / 240, 2);
    expect(r.w).toBeCloseTo(208 / 320, 2);
    expect(r.h).toBeCloseTo(148 / 240, 2);
  });

  it("finds nothing in a screenshot, bright or dark all over", () => {
    expect(
      findScreen(
        image(320, 180, () => [230, 180, 230]),
        320,
        180,
      ),
    ).toBeNull();
    expect(
      findScreen(
        image(320, 180, () => [20, 10, 40]),
        320,
        180,
      ),
    ).toBeNull();
  });
});

describe("preparePhoto", () => {
  // Pink that brightens left to right, like glare; thin white strokes (text); a wide bright bar.
  const w = 400;
  const h = 200;
  const stroke = (x: number) => x % 40 >= 20 && x % 40 < 23 && x < 300;
  const bar = (x: number) => x >= 330 && x < 370;
  const photo = () =>
    image(w, h, (x, y) => {
      const base = 120 + (x * 60) / w;
      if (y >= 80 && y < 120 && (stroke(x) || bar(x))) return [base + 70, base + 70, base + 70];
      return [base, base - 40, base];
    });

  it("turns thin bright strokes dark and everything else white, glare and bar included", () => {
    const px = photo();
    preparePhoto(px, w, h);
    expect(at(px, w, 21, 100)).toBeLessThan(80);
    expect(at(px, w, 261, 100)).toBeLessThan(80);
    expect(at(px, w, 10, 100)).toBeGreaterThan(200);
    expect(at(px, w, 350, 100)).toBeGreaterThan(200);
    expect(at(px, w, 21, 20)).toBeGreaterThan(200);
  });

  it("leaves noise in a dark room white", () => {
    let seed = 1;
    const noise = () => ((seed = (seed * 16807) % 2147483647) % 12) as number;
    const px = image(w, h, () => {
      const n = 20 + noise();
      return [n, n, n];
    });
    preparePhoto(px, w, h);
    let dark = 0;
    for (let i = 0; i < w * h; i++) if (px[i * 4]! < 128) dark++;
    expect(dark).toBe(0);
  });
});

describe("prepareScreenshot", () => {
  it("greys by the lowest channel, so white text stands out from pink", () => {
    const px = image(4, 1, (x) => (x === 0 ? [255, 255, 255] : [230, 150, 230]));
    prepareScreenshot(px, 4, 1);
    expect(at(px, 4, 0, 0)).toBe(255);
    expect(at(px, 4, 1, 0)).toBe(150);
  });

  it("turns a mostly dark screen to dark text on light", () => {
    const px = image(4, 1, (x) => (x === 0 ? [250, 250, 250] : [10, 10, 10]));
    prepareScreenshot(px, 4, 1);
    expect(at(px, 4, 0, 0)).toBe(5);
    expect(at(px, 4, 1, 0)).toBe(245);
  });
});
