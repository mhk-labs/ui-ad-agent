/**
 * Browser-only. SCREEN REPLACEMENT for hands-on shots.
 *
 * The video model makes a clip of a person holding a phone whose screen is
 * flat chroma green. We never let it draw the UI. Instead, per frame:
 *  1. find the green screen and fit its four corners (lines along each edge
 *     where green meets the dark bezel, so rounded corners and a thumb
 *     crossing the edge do not pull the fit),
 *  2. place the untouched screenshot onto those corners with one uniform fit
 *     (it keeps its own proportions; spare screen area is black),
 *  3. replace only green pixels, so a finger on the screen stays on top.
 * The corners per frame are kept (the "track"), so QA can later flatten the
 * screen back out of any rendered frame and compare it with the screenshot.
 */

export type Pt = [number, number];
export type Quad = [Pt, Pt, Pt, Pt]; // top-left, top-right, bottom-right, bottom-left
export type Track = { width: number; height: number; fps: number; corners: (Quad | null)[] };

/* ---------- homography ---------- */

function solve8(A: number[][], b: number[]) {
  const n = 8;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c] / M[c][c];
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((row, i) => row[n] / row[i]);
}

/** 3x3 homography (row-major, h33 = 1) taking src[i] to dst[i]. */
export function homography(src: Pt[], dst: Pt[]): number[] {
  const A: number[][] = [];
  const b: number[] = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = src[i];
    const [u, v] = dst[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
    b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
    b.push(v);
  }
  const h = solve8(A, b);
  return [h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1];
}

export function applyH(H: number[], x: number, y: number): Pt {
  const w = H[6] * x + H[7] * y + H[8];
  return [(H[0] * x + H[1] * y + H[2]) / w, (H[3] * x + H[4] * y + H[5]) / w];
}

const UNIT: Pt[] = [
  [0, 0],
  [1, 0],
  [1, 1],
  [0, 1],
];

/* ---------- finding the green screen ---------- */

/** How strongly green a pixel is above its other channels. */
const spillOf = (r: number, g: number, b: number) => g - Math.max(r, b);
/** Chroma-key weight 0..1: 1 is screen, 0 is anything else. */
export const keyWeight = (r: number, g: number, b: number) => Math.min(1, Math.max(0, (spillOf(r, g, b) - 12) / 45));

function fitLine(pts: Pt[]) {
  let mx = 0,
    my = 0;
  for (const [x, y] of pts) {
    mx += x;
    my += y;
  }
  mx /= pts.length;
  my /= pts.length;
  let sxx = 0,
    sxy = 0,
    syy = 0;
  for (const [x, y] of pts) {
    sxx += (x - mx) ** 2;
    sxy += (x - mx) * (y - my);
    syy += (y - my) ** 2;
  }
  const a = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  return { p: [mx, my] as Pt, d: [Math.cos(a), Math.sin(a)] as Pt };
}

function intersect(a: { p: Pt; d: Pt }, b: { p: Pt; d: Pt }): Pt | null {
  const den = a.d[0] * b.d[1] - a.d[1] * b.d[0];
  if (Math.abs(den) < 1e-9) return null;
  const t = ((b.p[0] - a.p[0]) * b.d[1] - (b.p[1] - a.p[1]) * b.d[0]) / den;
  return [a.p[0] + t * a.d[0], a.p[1] + t * a.d[1]];
}

/** Find the screen's corners in one frame, or null if there is no clear green screen. */
export function findScreen(data: Uint8ClampedArray, W: number, H: number): Quad | null {
  const green = (x: number, y: number) => {
    const i = (y * W + x) * 4;
    return spillOf(data[i], data[i + 1], data[i + 2]) > 45;
  };
  const lum = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= W || y >= H) return 255;
    const i = (Math.round(y) * W + Math.round(x)) * 4;
    return 0.3 * data[i] + 0.59 * data[i + 1] + 0.11 * data[i + 2];
  };
  const left: Pt[] = [],
    right: Pt[] = [],
    top: Pt[] = [],
    bottom: Pt[] = [];
  let count = 0;
  for (let y = 0; y < H; y++) {
    let a = -1,
      b = -1;
    for (let x = 0; x < W; x++)
      if (green(x, y)) {
        a = x;
        break;
      }
    if (a < 0) continue;
    for (let x = W - 1; x >= a; x--)
      if (green(x, y)) {
        b = x;
        break;
      }
    count += b - a;
    if (b - a > W * 0.08) {
      left.push([a, y]);
      right.push([b, y]);
    }
  }
  if (count < W * H * 0.01) return null;
  for (let x = 0; x < W; x++) {
    let a = -1,
      b = -1;
    for (let y = 0; y < H; y++)
      if (green(x, y)) {
        a = y;
        break;
      }
    if (a < 0) continue;
    for (let y = H - 1; y >= a; y--)
      if (green(x, y)) {
        b = y;
        break;
      }
    if (b - a > H * 0.08) {
      top.push([x, a]);
      bottom.push([x, b]);
    }
  }
  if (left.length < 20 || top.length < 20) return null;

  // A real edge is where green meets the dark bezel; skin (a thumb over the edge) is bright.
  const onBezel = (pts: Pt[], dx: number, dy: number) => pts.filter(([x, y]) => lum(x + dx * 5, y + dy * 5) < 85);
  let seed = 7;
  const rand = (n: number) => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed % n;
  };
  // RANSAC: the edge is the longest straight run; rounded corners and fingers drop out.
  const ransac = (pts: Pt[]) => {
    if (pts.length < 10) return null;
    let best: Pt[] | null = null;
    for (let it = 0; it < 200; it++) {
      const a = pts[rand(pts.length)],
        b = pts[rand(pts.length)];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (len < 20) continue;
      const nx = -(b[1] - a[1]) / len,
        ny = (b[0] - a[0]) / len;
      const inliers = pts.filter(([x, y]) => Math.abs((x - a[0]) * nx + (y - a[1]) * ny) < 1.5);
      if (!best || inliers.length > best.length) best = inliers;
    }
    return best && best.length >= 10 ? fitLine(best) : null;
  };
  const L = ransac(onBezel(left, -1, 0)),
    R = ransac(onBezel(right, 1, 0)),
    T = ransac(onBezel(top, 0, -1)),
    B = ransac(onBezel(bottom, 0, 1));
  if (!L || !R || !T || !B) return null;
  const q = [intersect(T, L), intersect(T, R), intersect(B, R), intersect(B, L)];
  if (q.some((p) => !p || p[0] < -W || p[0] > 2 * W || p[1] < -H || p[1] > 2 * H)) return null;
  return q as Quad;
}

/* ---------- placing the screenshot ---------- */

/** Where the screenshot sits inside the screen (0..1 of the screen), fitted with one uniform scale. */
export function fitInScreen(q: Quad, shotW: number, shotH: number) {
  const len = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const screenAspect = (len(q[0], q[1]) + len(q[3], q[2])) / (len(q[0], q[3]) + len(q[1], q[2]));
  const shotAspect = shotW / shotH;
  let w = 1,
    h = 1;
  if (shotAspect > screenAspect) h = screenAspect / shotAspect;
  else w = shotAspect / screenAspect;
  return { x: (1 - w) / 2, y: (1 - h) / 2, w, h };
}

const scaleQuad = (q: Quad, s: number): Quad => q.map(([x, y]) => [x * s, y * s]) as Quad;

/* ---------- media helpers ---------- */

const loadImage = (url: string) =>
  new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("The screenshot could not be loaded."));
    img.src = url;
  });

async function openVideo(url: string) {
  // Load into memory so frames can be sought exactly.
  const blob = await (await fetch(url)).blob();
  const v = document.createElement("video");
  v.muted = true;
  v.playsInline = true;
  v.src = URL.createObjectURL(blob);
  await new Promise<void>((resolve, reject) => {
    v.onloadeddata = () => resolve();
    v.onerror = () => reject(new Error("The clip could not be decoded."));
  });
  return v;
}

const seek = (v: HTMLVideoElement, t: number) =>
  new Promise<void>((resolve) => {
    v.onseeked = () => resolve();
    v.currentTime = t;
  });

/* ---------- tracking ---------- */

/**
 * Find the screen in every frame of a clip. Corners are smoothed over time so
 * the screen does not shimmer; a frame where the screen is not found reuses
 * the previous corners. Throws if the screen is found in too few frames.
 */
export function trackClip(url: string, fps = 24, onProgress?: (p: number) => void): Promise<Track> {
  return oneAtATime(() => trackNow(url, fps, onProgress));
}

/**
 * Clips are tracked and composited one at a time: several 1080p clips decoded and
 * scanned at once can run a browser tab out of memory (seen with Kling's 1088x1904).
 */
let queue: Promise<unknown> = Promise.resolve();
function oneAtATime<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn, fn);
  queue = run.catch(() => undefined);
  return run;
}

/** The screen finder is tuned on 720-wide frames; larger clips are scanned at that size. */
const TRACK_WIDTH = 720;

async function trackNow(url: string, fps: number, onProgress?: (p: number) => void): Promise<Track> {
  const v = await openVideo(url);
  const W = v.videoWidth,
    H = v.videoHeight;
  const n = Math.max(1, Math.floor(v.duration * fps));
  // Scan a smaller copy, then scale the corners back to the clip's own pixels.
  const k = Math.min(1, TRACK_WIDTH / W);
  const cw = Math.round(W * k),
    ch = Math.round(H * k);
  const c = document.createElement("canvas");
  c.width = cw;
  c.height = ch;
  const ctx = c.getContext("2d", { willReadFrequently: true })!;
  const corners: (Quad | null)[] = [];
  let prev: Quad | null = null;
  let found = 0;
  for (let f = 0; f < n; f++) {
    await seek(v, (f + 0.5) / fps);
    ctx.drawImage(v, 0, 0, cw, ch);
    let q = findScreen(ctx.getImageData(0, 0, cw, ch).data, cw, ch);
    if (q && k < 1) q = q.map(([x, y]) => [x / k, y / k]) as Quad;
    if (q) {
      found++;
      if (prev) q = q.map((p, i) => [p[0] * 0.6 + prev![i][0] * 0.4, p[1] * 0.6 + prev![i][1] * 0.4]) as Quad;
      prev = q;
    }
    corners.push(q ?? prev);
    onProgress?.((f + 1) / n);
  }
  URL.revokeObjectURL(v.src);
  if (found < n * 0.8) throw new Error("The phone screen could not be followed through the clip. Try generating it again.");
  // Fill any frames at the very start that came before the first detection.
  const first = corners.find((q) => q);
  return { width: W, height: H, fps, corners: corners.map((q) => q ?? first ?? null) };
}

/* ---------- compositing ---------- */

/**
 * Composite the screenshot into every frame and encode an MP4 at the given
 * size (the clip is scaled up to fill it, the screenshot is drawn at full
 * output resolution so text stays sharp). Returns a blob URL.
 */
export function compositeClip(clipUrl: string, track: Track, shotUrl: string, outW: number, outH: number, onProgress?: (p: number) => void): Promise<string> {
  return oneAtATime(() => compositeNow(clipUrl, track, shotUrl, outW, outH, onProgress));
}

async function compositeNow(clipUrl: string, track: Track, shotUrl: string, outW: number, outH: number, onProgress?: (p: number) => void): Promise<string> {
  const { Output, Mp4OutputFormat, BufferTarget, CanvasSource } = await import("mediabunny");
  const v = await openVideo(clipUrl);
  const shot = await loadImage(shotUrl);
  const sc = document.createElement("canvas");
  sc.width = shot.naturalWidth;
  sc.height = shot.naturalHeight;
  const sctx = sc.getContext("2d")!;
  sctx.drawImage(shot, 0, 0);
  const S = sctx.getImageData(0, 0, sc.width, sc.height).data;
  const SW = sc.width,
    SH = sc.height;

  const c = document.createElement("canvas");
  c.width = outW;
  c.height = outH;
  const ctx = c.getContext("2d", { willReadFrequently: true })!;
  // Fill the frame with the clip, pushed in on the phone (QA uses the same framing).
  const { s, ox, oy } = clipFraming(track, outW, outH);

  const output = new Output({ format: new Mp4OutputFormat(), target: new BufferTarget() });
  const source = new CanvasSource(c, { codec: "avc", bitrate: 16e6 });
  output.addVideoTrack(source, { frameRate: track.fps });
  await output.start();

  for (let f = 0; f < track.corners.length; f++) {
    await seek(v, (f + 0.5) / track.fps);
    ctx.drawImage(v, ox, oy, track.width * s, track.height * s);
    const q = track.corners[f];
    if (q) {
      const Q = q.map(([x, y]) => [x * s + ox, y * s + oy]) as Quad;
      const [x0, y0, x1, y1] = screenBox(Q, outW, outH);
      const img = ctx.getImageData(x0, y0, x1 - x0, y1 - y0);
      placeScreenshot(img, x0, y0, Q, S, SW, SH);
      ctx.putImageData(img, x0, y0);
    }
    await source.add(f / track.fps, 1 / track.fps);
    onProgress?.((f + 1) / track.corners.length);
  }
  await output.finalize();
  URL.revokeObjectURL(v.src);
  const buffer = (output.target as InstanceType<typeof BufferTarget>).buffer;
  if (!buffer) throw new Error("The composited clip could not be encoded.");
  return URL.createObjectURL(new Blob([buffer], { type: "video/mp4" }));
}

/* ---------- shared per-frame placement ---------- */

/** Pixel box around the screen, padded a little, clamped to the frame. */
export function screenBox(Q: Quad, W: number, H: number): [number, number, number, number] {
  // Extra room above the screen: a filmed phone's notch can push the found top edge below
  // the green "ears" either side of it, which then need keying too (they turn bezel black).
  const top = Math.min(...Q.map((p) => p[1]));
  const ears = Math.max(4, Math.round((Math.max(...Q.map((p) => p[1])) - top) * 0.08));
  return [
    Math.max(0, Math.floor(Math.min(...Q.map((p) => p[0]))) - 4),
    Math.max(0, Math.floor(top) - ears),
    Math.min(W, Math.ceil(Math.max(...Q.map((p) => p[0]))) + 4),
    Math.min(H, Math.ceil(Math.max(...Q.map((p) => p[1]))) + 4),
  ];
}

/**
 * Key out the green screen in `img` (a crop whose top-left is at x0,y0 in the
 * frame) and place the screenshot there. Used to make the film and, by QA, to
 * rebuild exactly what a frame should look like.
 */
export function placeScreenshot(img: ImageData, x0: number, y0: number, Q: Quad, S: Uint8ClampedArray, SW: number, SH: number) {
  const d = img.data;
  const bw = img.width,
    bh = img.height;
  const Hinv = homography(Q, UNIT);
  const fit = fitInScreen(Q, SW, SH);
  const col = [0, 0, 0];
  for (let y = 0; y < bh; y++) {
    for (let x = 0; x < bw; x++) {
      const i = (y * bw + x) * 4;
      const spill = spillOf(d[i], d[i + 1], d[i + 2]);
      // Pull green light off the bezel and finger edges.
      if (spill > 0) d[i + 1] -= spill * 0.85;
      const k = Math.min(1, Math.max(0, (spill - 12) / 45));
      if (k <= 0) continue;
      const [su, sv] = applyH(Hinv, x + x0 + 0.5, y + y0 + 0.5);
      const u = (su - fit.x) / fit.w,
        w = (sv - fit.y) / fit.h;
      if (u < 0 || u > 1 || w < 0 || w > 1) col[0] = col[1] = col[2] = 0;
      else {
        // Bilinear sample of the screenshot.
        const sx = Math.min(SW - 1.001, Math.max(0, u * SW - 0.5));
        const sy = Math.min(SH - 1.001, Math.max(0, w * SH - 0.5));
        const xa = sx | 0,
          ya = sy | 0,
          fx = sx - xa,
          fy = sy - ya;
        for (let c = 0; c < 3; c++) {
          const i00 = (ya * SW + xa) * 4 + c,
            i10 = i00 + 4,
            i01 = i00 + SW * 4,
            i11 = i01 + 4;
          col[c] = (S[i00] * (1 - fx) + S[i10] * fx) * (1 - fy) + (S[i01] * (1 - fx) + S[i11] * fx) * fy;
        }
      }
      d[i] = d[i] * (1 - k) + col[0] * k;
      d[i + 1] = d[i + 1] * (1 - k) + col[1] * k;
      d[i + 2] = d[i + 2] * (1 - k) + col[2] * k;
    }
  }
}

/* ---------- QA: rebuild the frame from the original screenshot and diff ---------- */

const CELL = 10; // comparison grid, frame pixels
const TOL = 28; // brightness difference of 3x3 averages still counted as the same (video compression)
const CHROMA_TOL = 70; // colour difference allowed; video keeps colour at half resolution
const HOT = 0.3; // share of a cell that must differ for it to count as changed
const TINT = 14; // average colour shift for a cell to count as recoloured

/**
 * QA for one rendered frame of a hands-on step. We rebuild what the frame must
 * look like (the raw green clip at that moment with the ORIGINAL screenshot
 * placed exactly as the film was made) and compare the two in small cells,
 * like the main pixel check. Pixels where the raw clip is not green (the hand)
 * are skipped. Changed cells are reported in screenshot coordinates.
 */
export function compareScreen(frame: ImageData, raw: ImageData, Q: Quad, shot: ImageData) {
  const W = frame.width,
    H = frame.height;
  const [x0, y0, x1, y1] = screenBox(Q, W, H);
  const bw = x1 - x0,
    bh = y1 - y0;
  // Expected: the raw frame's screen box with the original screenshot placed in.
  const expected = new ImageData(bw, bh);
  for (let y = 0; y < bh; y++) {
    const from = ((y + y0) * W + x0) * 4;
    expected.data.set(raw.data.subarray(from, from + bw * 4), y * bw * 4);
  }
  const green = new Uint8Array(bw * bh);
  for (let i = 0, p = 0; p < bw * bh; p++, i += 4) green[p] = keyWeight(expected.data[i], expected.data[i + 1], expected.data[i + 2]) >= 0.95 ? 1 : 0;
  // Only check pixels well inside the green area: right at its edge (the screen's rounded
  // corners, the bezel, a finger's outline) video compression smears colour across the
  // boundary, which is not a change to the UI.
  const R = 3;
  const isScreen = new Uint8Array(bw * bh);
  for (let y = R; y < bh - R; y++) {
    for (let x = R; x < bw - R; x++) {
      let all = green[y * bw + x] === 1;
      for (let dy = -R; dy <= R && all; dy++) for (let dx = -R; dx <= R && all; dx++) all = green[(y + dy) * bw + x + dx] === 1;
      if (all) isScreen[y * bw + x] = 1;
    }
  }
  placeScreenshot(expected, x0, y0, Q, shot.data, shot.width, shot.height);

  const e = expected.data;
  const f = frame.data;
  const at = (x: number, y: number) => ((y + y0) * W + (x + x0)) * 4;
  // Compare 3x3 averages, not single pixels: compression blurs tiny high-contrast details
  // (status bar icons, thin text edges), but a changed digit or label still moves the average.
  const avg = (d: Uint8ClampedArray, stride: number, i: number, c: number) =>
    (d[i - stride - 4 + c] + d[i - stride + c] + d[i - stride + 4 + c] + d[i - 4 + c] + d[i + c] + d[i + 4 + c] + d[i + stride - 4 + c] + d[i + stride + c] + d[i + stride + 4 + c]) / 9;
  // Video stores colour at half the resolution of brightness, so tiny saturated details
  // (a yellow battery badge) drift in colour. Compare brightness strictly and colour loosely:
  // a changed price or label is above all a change in brightness. Broad recolouring is
  // still caught by the per-cell colour shift (TINT) below.
  const near = (i: number, j: number) => {
    const fr = avg(f, W * 4, i, 0),
      fg = avg(f, W * 4, i, 1),
      fb = avg(f, W * 4, i, 2);
    const er = avg(e, bw * 4, j, 0),
      eg = avg(e, bw * 4, j, 1),
      eb = avg(e, bw * 4, j, 2);
    const fy = 0.299 * fr + 0.587 * fg + 0.114 * fb,
      ey = 0.299 * er + 0.587 * eg + 0.114 * eb;
    return Math.abs(fy - ey) <= TOL && Math.abs(fr - fy - (er - ey)) <= CHROMA_TOL && Math.abs(fb - fy - (eb - ey)) <= CHROMA_TOL;
  };
  const cols = Math.ceil(bw / CELL),
    rows = Math.ceil(bh / CELL);
  const bad = new Uint16Array(cols * rows),
    seen = new Uint16Array(cols * rows);
  const tone = new Float64Array(cols * rows * 3);
  let total = 0,
    wrong = 0,
    covered = 0;
  for (let y = 1; y < bh - 1; y++) {
    for (let x = 1; x < bw - 1; x++) {
      const p = y * bw + x;
      if (!isScreen[p]) {
        // Count pixels inside the screen that something covers (the hand), for the "covered" share.
        if (!green[p] && (green[p - 1] || green[p + 1])) covered++;
        continue;
      }
      const j = p * 4;
      const i = at(x, y);
      const ok = near(i, j);
      const c = Math.floor(y / CELL) * cols + Math.floor(x / CELL);
      seen[c]++;
      total++;
      for (let k = 0; k < 3; k++) tone[c * 3 + k] += f[i + k] - e[j + k];
      if (!ok) {
        wrong++;
        bad[c]++;
      }
    }
  }
  // Changed cells, mapped back to 0..1 of the screenshot so they can be named by element.
  const toShot = homography(Q, UNIT);
  const fit = fitInScreen(Q, shot.width, shot.height);
  const hot: Pt[] = [];
  let tinted = 0,
    counted = 0;
  for (let c = 0; c < bad.length; c++) {
    if (seen[c] < 30) continue;
    counted++;
    // Average shift of this cell, as brightness and as colour.
    const tr = tone[c * 3] / seen[c],
      tg = tone[c * 3 + 1] / seen[c],
      tb = tone[c * 3 + 2] / seen[c];
    const lumaOff = Math.abs(0.299 * tr + 0.587 * tg + 0.114 * tb);
    const colourOff = Math.max(Math.abs(tr), Math.abs(tg), Math.abs(tb));
    // Recolouring is judged across the whole screen (the share of tinted cells); a single
    // small cell drifting in colour is compression, so on its own only brightness counts.
    if (colourOff > TINT) tinted++;
    if (bad[c] / seen[c] < HOT && lumaOff <= TINT) continue;
    const cx = (c % cols) * CELL + CELL / 2 + x0,
      cy = Math.floor(c / cols) * CELL + CELL / 2 + y0;
    const [su, sv] = applyH(toShot, cx, cy);
    hot.push([(su - fit.x) / fit.w, (sv - fit.y) / fit.h]);
  }
  return { match: total ? 1 - wrong / total : 0, compared: total, covered, hot, tinted: counted ? tinted / counted : 0, box: [x0, y0, bw, bh] as const };
}

/**
 * How a filmed clip sits in the ad's frame: it always fills the frame, and is
 * pushed in gently (up to 1.4x) so the phone screen is about 40% of the frame height,
 * centred a little below the middle where the caption is not. The push never
 * shows past the clip's edges or crops the screen at any point in the clip.
 * The composite and QA both use this, so QA rebuilds exactly what is shown.
 */
export function clipFraming(track: { width: number; height: number; corners: (Quad | number[][] | null)[] }, outW: number, outH: number) {
  const W = track.width,
    H = track.height;
  const base = Math.max(outW / W, outH / H);
  const plain = { s: base, ox: (outW - W * base) / 2, oy: (outH - H * base) / 2 };
  const qs = track.corners.filter((q): q is Quad => !!q && q.length === 4);
  if (!qs.length) return plain;
  let minX = Infinity,
    maxX = -Infinity,
    minY = Infinity,
    maxY = -Infinity,
    height = 0,
    cx = 0,
    cy = 0;
  for (const q of qs) {
    const xs = q.map((p) => p[0]),
      ys = q.map((p) => p[1]);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    [minX, maxX, minY, maxY] = [Math.min(minX, x0), Math.max(maxX, x1), Math.min(minY, y0), Math.max(maxY, y1)];
    height += (y1 - y0) / qs.length;
    cx += (x0 + x1) / 2 / qs.length;
    cy += (y0 + y1) / 2 / qs.length;
  }
  // Wanted: the screen at about 40% of the frame height, a gentle push (more makes a phone look like a
  // tablet). Allowed: the screen's whole path stays in frame with a margin.
  const zoom = Math.min(1.4, (0.4 * outH) / (height * base), (0.9 * outW) / ((maxX - minX) * base), (0.84 * outH) / ((maxY - minY) * base));
  if (zoom <= 1.02) return plain;
  const s = base * zoom;
  const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
  return { s, ox: clamp(outW / 2 - cx * s, outW - W * s, 0), oy: clamp(outH * 0.56 - cy * s, outH - H * s, 0) };
}

/** One frame of a clip, drawn at a given size and framing (for QA). */
export async function clipFrameAt(url: string, t: number, outW: number, outH: number, framing?: { s: number; ox: number; oy: number }): Promise<ImageData> {
  const v = await openVideo(url);
  await seek(v, t);
  const c = document.createElement("canvas");
  c.width = outW;
  c.height = outH;
  const ctx = c.getContext("2d", { willReadFrequently: true })!;
  const s0 = Math.max(outW / v.videoWidth, outH / v.videoHeight);
  const { s, ox, oy } = framing ?? { s: s0, ox: (outW - v.videoWidth * s0) / 2, oy: (outH - v.videoHeight * s0) / 2 };
  ctx.drawImage(v, ox, oy, v.videoWidth * s, v.videoHeight * s);
  URL.revokeObjectURL(v.src);
  return ctx.getImageData(0, 0, outW, outH);
}

export { scaleQuad };
