// Turns a GTA 6 screenshot, or a phone photo of the TV, into dark text on white for Tesseract. Pure
// functions on RGBA pixels, so they run in the browser and in tests alike.
//
// Tuned on the owner's screens (2026-12-08): six PS5 screenshots, and six iPhone photos of a TV in
// a dark room. The game writes white and pale grey on pink and purple; a photo adds glare, a dark
// room around the screen, uneven brightness and noise. Plain grey and one threshold for the whole
// image lost almost all of a photo's text.

/** Where the screen sits in a photo, as fractions of the image. */
export type Region = { x: number; y: number; w: number; h: number };

const lowest = (px: Uint8ClampedArray, i: number) => Math.min(px[i]!, px[i + 1]!, px[i + 2]!);

/** The first and last index of the longest run where `ok` holds, or null. */
function longestRun(n: number, ok: (i: number) => boolean): [number, number] | null {
  let best: [number, number] | null = null;
  let start = -1;
  for (let i = 0; i <= n; i++) {
    if (i < n && ok(i)) {
      if (start < 0) start = i;
    } else if (start >= 0) {
      if (!best || i - 1 - start > best[1] - best[0]) best = [start, i - 1];
      start = -1;
    }
  }
  return best;
}

/**
 * The TV in a photo: the longest band of rows that are mostly bright, then the longest band of
 * columns within it. Given a small copy of the image (a few hundred pixels wide). Null for a
 * screenshot, where the screen is the whole image, or when no large bright rectangle stands out.
 */
export function findScreen(px: Uint8ClampedArray, w: number, h: number): Region | null {
  const bright = (x: number, y: number) => lowest(px, (y * w + x) * 4) > 128;
  const rows = longestRun(h, (y) => {
    let n = 0;
    for (let x = 0; x < w; x++) if (bright(x, y)) n++;
    return n > w * 0.3;
  });
  if (!rows) return null;
  const [y0, y1] = rows;
  const cols = longestRun(w, (x) => {
    let n = 0;
    for (let y = y0; y <= y1; y++) if (bright(x, y)) n++;
    return n > (y1 - y0 + 1) * 0.5;
  });
  if (!cols) return null;
  const [x0, x1] = cols;
  const area = ((x1 - x0 + 1) * (y1 - y0 + 1)) / (w * h);
  if (area < 0.2 || area > 0.9) return null;
  // A little room around it, so the screen's edges are kept.
  const m = Math.round(w / 80);
  const left = Math.max(0, x0 - m);
  const top = Math.max(0, y0 - m);
  return {
    x: left / w,
    y: top / h,
    w: (Math.min(w - 1, x1 + m) - left + 1) / w,
    h: (Math.min(h - 1, y1 + m) - top + 1) / h,
  };
}

/** Min (or max) over a window of `k` along each row, in place: van Herk / Gil-Werman, O(n). */
function slideRows(a: Float32Array, w: number, h: number, k: number, max: boolean) {
  const g = new Float32Array(w);
  const f = new Float32Array(w);
  const r = k >> 1;
  for (let y = 0; y < h; y++) {
    const o = y * w;
    for (let x = 0; x < w; x++) {
      const v = a[o + x]!;
      g[x] = x % k === 0 ? v : max ? Math.max(g[x - 1]!, v) : Math.min(g[x - 1]!, v);
    }
    for (let x = w - 1; x >= 0; x--) {
      const v = a[o + x]!;
      f[x] =
        x === w - 1 || (x + 1) % k === 0
          ? v
          : max
            ? Math.max(f[x + 1]!, v)
            : Math.min(f[x + 1]!, v);
    }
    for (let x = 0; x < w; x++) {
      const lo = f[Math.max(0, x - r)]!;
      const hi = g[Math.min(w - 1, x + r)]!;
      a[o + x] = max ? Math.max(lo, hi) : Math.min(lo, hi);
    }
  }
}

function transpose(a: Float32Array, w: number, h: number): Float32Array {
  const t = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) t[x * h + y] = a[y * w + x]!;
  return t;
}

/** Min or max over a k by k square. */
function square(a: Float32Array, w: number, h: number, k: number, max: boolean): Float32Array {
  slideRows(a, w, h, k, max);
  const t = transpose(a, w, h);
  slideRows(t, h, w, k, max);
  return transpose(t, h, w);
}

/**
 * In place, for a screenshot: each pixel's lowest channel as grey (the game writes white or pale grey
 * on pink and purple; white is high in every channel and the background is not), turned to dark on
 * light when the screen is mostly dark. Tesseract's own threshold does the rest. It read every line
 * of the owner's screenshots (2.4.1), better than the photo preparation below.
 */
export function prepareScreenshot(px: Uint8ClampedArray, w: number, h: number): void {
  const n = w * h;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const grey = lowest(px, i * 4);
    px[i * 4] = px[i * 4 + 1] = px[i * 4 + 2] = grey;
    sum += grey;
  }
  if (sum / n < 128) {
    for (let i = 0; i < n; i++) px[i * 4] = px[i * 4 + 1] = px[i * 4 + 2] = 255 - px[i * 4]!;
  }
}

/** The window sizes, set for an image 2560 pixels wide, and the noise floor. */
const STROKE = 45;
const REACH = 3;
const FLOOR = 20;

/**
 * In place, for a photo of the TV: dark text on white. Each pixel's brightness minus its opening over a square wider than a
 * letter's stroke (a white top-hat: text stays; the pink background, glare, the scrollbar and a
 * washed-out screen go; it beat the lowest channel here), smoothed, then
 * scaled by the brightest text nearby, so faint and bright text come out alike. A floor keeps the
 * noise of a dark room from being scaled up. Dark text on a light box (the highlighted row) is lost.
 */
export function preparePhoto(px: Uint8ClampedArray, w: number, h: number): void {
  const n = w * h;
  const k = Math.max(3, Math.round((w * STROKE) / 2560) | 1);
  const grey = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    grey[i] = 0.299 * px[i * 4]! + 0.587 * px[i * 4 + 1]! + 0.114 * px[i * 4 + 2]!;
  }
  const open = square(square(grey.slice(), w, h, k, false), w, h, k, true);
  const top = new Float32Array(n);
  for (let i = 0; i < n; i++) top[i] = grey[i]! - open[i]!;
  const smooth = new Float32Array(n);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      smooth[i] =
        (top[i - w - 1]! +
          top[i - w]! +
          top[i - w + 1]! +
          top[i - 1]! +
          top[i]! +
          top[i + 1]! +
          top[i + w - 1]! +
          top[i + w]! +
          top[i + w + 1]!) /
        9;
    }
  }
  const near = square(smooth.slice(), w, h, (k * REACH) | 1, true);
  for (let i = 0; i < n; i++) {
    const level = smooth[i]! / Math.max(near[i]!, FLOOR);
    const v = 255 - Math.max(0, Math.min(255, (level - 0.25) * 510));
    px[i * 4] = px[i * 4 + 1] = px[i * 4 + 2] = v;
    px[i * 4 + 3] = 255;
  }
}
