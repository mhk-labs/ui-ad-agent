import { PHONE, screenPlacement, sceneFrames, screenSize, type Rect } from "@/remotion/layout";
import { AdVideo } from "@/remotion/AdVideo";
import { ensureFont, resolvedFamily, textSize } from "./fonts";
import { dominantColor, luminance } from "./images";
import { applyH, clipFrameAt, clipFraming, compareScreen, fitInScreen, homography, type Quad } from "./screen-track";
import { isVisible, totalFrames, viewAt, visibleBox, type Hands, type Asset, type Box, type Project, type Scene, type UIElement } from "./template";

/**
 * FIDELITY QA (browser-only).
 * Renders real frames with the export renderer and checks that the app UI in
 * them is the uploaded screenshot, untouched: same pixels under one uniform
 * scale, same text, nothing covering or cropping what matters.
 *
 * "reference" is the original upload for each asset. It normally equals the
 * asset's own src; the stress test swaps in a tampered src so QA has
 * something to catch.
 */

export type Level = "fail" | "warn" | "pass" | "info";
export type Check = "pixels" | "color" | "text" | "zoom" | "tap" | "legibility" | "caption" | "cta" | "source";
/** Side by side: the screenshot and the video at the same spot, the changed area outlined. */
export type Closeup = { expectedUrl: string; actualUrl: string; diffUrl?: string };
export type Finding = { level: Level; check: Check; message: string; closeup?: Closeup };

export type FrameResult = {
  view: "full" | "zoomed" | "filmed";
  timeSec: number;
  /** Share of compared pixels that match the source, 0..1. */
  match: number;
  actualUrl: string;
  diffUrl: string;
  /** The screenshot as it should appear at this moment (not for filmed frames). */
  expectedUrl?: string;
  /** Areas that differ in this frame (0 when it matches). */
  issues: number;
};

export type TextRow = { label: string; expected: string; read: string; ok: boolean; note?: string };

export type SceneReport = {
  sceneId: string;
  title: string;
  frames: FrameResult[];
  text: TextRow[];
  findings: Finding[];
};

export type QaReport = {
  verdict: "pass" | "warn" | "fail";
  scenes: SceneReport[];
  general: Finding[];
  counts: { fail: number; warn: number };
  /** What was checked, for the summary. */
  stats: { scenes: number; frames: number; texts: number; screenshots: number };
};

const pct = (v: number) => `${(v * 100).toFixed(1)}%`;
const centreOf = (b: Box) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });
const area = (b: Box) => b.w * b.h;
const contains = (b: Box, p: { x: number; y: number }) => p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h;
function intersect(a: Rect, b: Rect): Rect {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  return { x, y, w: Math.max(0, Math.min(a.x + a.w, b.x + b.w) - x), h: Math.max(0, Math.min(a.y + a.h, b.y + b.h) - y) };
}
function overlap(a: Box, b: Box): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}

/* ------------------------------------------------------------------ */
/* Rule checks: read the template only, no rendering.                   */
/* ------------------------------------------------------------------ */

export function ruleFindings(scene: Scene, asset: Asset | undefined): Finding[] {
  const out: Finding[] = [];
  if (scene.type !== "step" || !asset) return out;
  const els = asset.elements;

  // A pan sweeps the whole screen, so nothing is cut off for long; only push and pull hold a framing.
  if (scene.focus && scene.focus.move !== "pan") {
    const view = visibleBox(scene.focus);
    for (const el of els) {
      const shown = overlap(el.box, view) / Math.max(area(el.box), 1e-6);
      if (shown <= 0.05 || shown >= 0.95) continue;
      // A price the zoom is aimed at must be whole. A neighbouring price only matters when enough
      // of it shows to look cut off: on a feed, a sliver at the edge of the view is just scenery.
      const isTarget = contains(el.box, scene.focus);
      if (el.kind === "price" && isTarget) out.push({ level: "fail", check: "zoom", message: `The zoom cuts through the price "${el.text ?? el.label}" it is aimed at (${Math.round(shown * 100)}% visible).` });
      // A pull back starts close and opens out within a second, so neighbours cut at the start are not worth a warning.
      else if (scene.focus.move === "pull") continue;
      else if (el.kind === "price" && shown >= 0.4)
        out.push({ level: "warn", check: "zoom", message: `The price "${el.text ?? el.label}" is cut off at the edge of the zoomed view (${Math.round(shown * 100)}% visible).` });
      else if (isTarget) out.push({ level: "warn", check: "zoom", message: `The zoom cuts off part of "${el.label}", the element it is aimed at.` });
    }
  }
  if (scene.focus && scene.tap && !isVisible(scene.tap, viewAt(scene.focus, scene.tap.atSec, scene.durationSec)))
    out.push({ level: "fail", check: "tap", message: "The tap point is outside the camera's view when the tap happens, so the tap is not seen." });

  if (scene.tap && els.length > 0) {
    if (!els.some((el) => contains(el.box, scene.tap!))) out.push({ level: "warn", check: "tap", message: "The tap lands on empty space, not on a tagged element." });
  }

  // Text height in the 1920px-tall video. Under ~22px it is hard to read on a phone.
  const screen = screenSize(asset);
  for (const el of els) {
    if (!el.text || (el.kind !== "price" && el.kind !== "button")) continue;
    const zoomedOn = scene.focus && isVisible(centreOf(el.box), scene.focus) ? scene.focus.scale : 1;
    const px = el.box.h * screen.h * zoomedOn;
    if (px < 22) out.push({ level: "warn", check: "legibility", message: `"${el.text}" is only ${Math.round(px)}px tall in the video and may be too small to read. Zoom in on it.` });
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Pixel check.                                                         */
/* ------------------------------------------------------------------ */

const images = new Map<string, Promise<HTMLImageElement>>();
function loadImage(url: string) {
  let p = images.get(url);
  if (!p) {
    p = new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("image"));
      img.src = url;
    });
    images.set(url, p);
  }
  return p;
}

const CELL = 12; // comparison grid cell, in half-resolution pixels
const TOLERANCE = 46; // per-channel difference (0..255) still counted as the same colour
const HOT = 0.3; // share of a cell's pixels that must differ for the cell to count as changed
const TINT = 14; // average per-channel colour difference for a cell to count as recoloured

const TEXT_HOT = 0.22; // the same two measures, for "did this one element's pixels change at all"
const TEXT_TINT = 10;

type Compared = { match: number; tinted: number; actualUrl: string; diffUrl: string; expectedUrl: string; hot: Rect[]; changedIn: (b: Box) => boolean; closeup: (b?: Box) => Closeup | undefined };

/**
 * Compare the phone screen area of a rendered frame with the source screenshot
 * drawn at the place the layout says it should be, using one uniform scale
 * taken from the file's real aspect ratio.
 */
function compare(frame: CanvasImageSource, place: { clip: Rect; image: Rect; opacity: number; radius: number }, source: HTMLImageElement, background: string): Compared {
  const { clip, image, opacity } = place;
  const k = 0.5;
  const W = Math.max(8, Math.round(clip.w * k));
  const H = Math.max(8, Math.round(clip.h * k));
  const make = () => {
    const c = document.createElement("canvas");
    c.width = W;
    c.height = H;
    return c;
  };

  const actual = make();
  actual.getContext("2d")!.drawImage(frame, clip.x, clip.y, clip.w, clip.h, 0, 0, W, H);

  // The expected picture takes the same path as the real frame: the screenshot drawn at
  // frame size (as the renderer draws it), then shrunk to the comparison size the same way.
  // Shrinking in one big step instead aliases thin strokes differently (a false "change").
  const full = document.createElement("canvas");
  full.width = Math.max(1, Math.round(clip.w));
  full.height = Math.max(1, Math.round(clip.h));
  const fx = full.getContext("2d")!;
  fx.fillStyle = "#fff";
  fx.fillRect(0, 0, full.width, full.height);
  // Uniform scale: height follows from the file's own aspect ratio, not the declared one.
  const drawnH = image.w * (source.naturalHeight / source.naturalWidth);
  fx.drawImage(source, image.x - clip.x, image.y - clip.y, image.w, drawnH);
  const expected = make();
  const ex = expected.getContext("2d")!;
  ex.drawImage(full, 0, 0, full.width, full.height, 0, 0, W, H);
  if (opacity < 0.999) {
    ex.globalAlpha = 1 - opacity;
    ex.fillStyle = background;
    ex.fillRect(0, 0, W, H);
    ex.globalAlpha = 1;
  }

  const a = actual.getContext("2d")!.getImageData(0, 0, W, H).data;
  const e = ex.getImageData(0, 0, W, H).data;
  const near = (i: number, j: number) => Math.abs(a[i] - e[j]) <= TOLERANCE && Math.abs(a[i + 1] - e[j + 1]) <= TOLERANCE && Math.abs(a[i + 2] - e[j + 2]) <= TOLERANCE;

  const r = place.radius * k; // rounded screen corners are not part of the screenshot
  const inCorner = (x: number, y: number) => {
    const cx = x < r ? r : x >= W - r ? W - r : -1;
    const cy = y < r ? r : y >= H - r ? H - r : -1;
    return cx >= 0 && cy >= 0 && (x - cx) ** 2 + (y - cy) ** 2 > (r - 2) ** 2;
  };

  const cols = Math.ceil(W / CELL);
  const rows = Math.ceil(H / CELL);
  const bad = new Uint16Array(cols * rows);
  const seen = new Uint16Array(cols * rows);
  const tone = new Float64Array(cols * rows * 3); // summed colour difference per cell and channel
  const diff = make();
  const dx = diff.getContext("2d")!;
  dx.drawImage(actual, 0, 0);
  dx.fillStyle = "rgba(255,255,255,0.72)";
  dx.fillRect(0, 0, W, H);
  const mark = dx.getImageData(0, 0, W, H);

  let total = 0;
  let wrong = 0;
  for (let y = 1; y < H - 1; y++) {
    for (let x = 1; x < W - 1; x++) {
      if (inCorner(x, y)) continue;
      const i = (y * W + x) * 4;
      let ok = near(i, i);
      // Allow a one-pixel shift, which resampling can cause on sharp text edges.
      for (let oy = -1; oy <= 1 && !ok; oy++) for (let ox = -1; ox <= 1 && !ok; ox++) ok = near(i, ((y + oy) * W + (x + ox)) * 4);
      const cell = Math.floor(y / CELL) * cols + Math.floor(x / CELL);
      seen[cell]++;
      total++;
      for (let ch = 0; ch < 3; ch++) tone[cell * 3 + ch] += a[i + ch] - e[i + ch];
      if (!ok) {
        wrong++;
        bad[cell]++;
        mark.data[i] = 226;
        mark.data[i + 1] = 30;
        mark.data[i + 2] = 60;
      }
    }
  }
  dx.putImageData(mark, 0, 0);

  // A cell is "hot" when a real share of it differs: a local change, not resampling noise.
  // A cell is "tinted" when its average colour is off: averaging hides edge noise,
  // so this catches colour shifts far too gentle for the per-pixel test.
  const hot: Rect[] = [];
  let tinted = 0;
  let counted = 0;
  for (let c = 0; c < bad.length; c++) {
    if (seen[c] < 20) continue;
    counted++;
    const off = Math.max(Math.abs(tone[c * 3]), Math.abs(tone[c * 3 + 1]), Math.abs(tone[c * 3 + 2])) / seen[c];
    const isTinted = off > TINT;
    if (isTinted) tinted++;
    if (bad[c] / seen[c] < HOT && !isTinted) continue;
    const cx = (c % cols) * CELL;
    const cy = Math.floor(c / cols) * CELL;
    // Back to source-normalised coordinates, so hot areas can be matched to tagged elements.
    hot.push({
      x: (cx / k + clip.x - image.x) / image.w,
      y: (cy / k + clip.y - image.y) / drawnH,
      w: CELL / k / image.w,
      h: CELL / k / drawnH,
    });
  }

  // Did the pixels inside one element's box change? Used to tell a real text change from a
  // reading difference. More sensitive than HOT, but still above what clean renders produce.
  const changedIn = (b: Box): boolean => {
    const x0 = (b.x * image.w + image.x - clip.x) * k;
    const y0 = (b.y * drawnH + image.y - clip.y) * k;
    const x1 = x0 + b.w * image.w * k;
    const y1 = y0 + b.h * drawnH * k;
    for (let cy = Math.max(0, Math.floor(y0 / CELL)); cy <= Math.min(rows - 1, Math.floor(y1 / CELL)); cy++) {
      for (let cx = Math.max(0, Math.floor(x0 / CELL)); cx <= Math.min(cols - 1, Math.floor(x1 / CELL)); cx++) {
        const c = cy * cols + cx;
        if (seen[c] < 20) continue;
        const off = Math.max(Math.abs(tone[c * 3]), Math.abs(tone[c * 3 + 1]), Math.abs(tone[c * 3 + 2])) / seen[c];
        if (bad[c] / seen[c] >= TEXT_HOT || off > TEXT_TINT) return true;
      }
    }
    return false;
  };

  /**
   * A close-up of one spot (an element's box, or by default every changed cell), from the
   * full-size screenshot and the full-size frame, with the spot outlined in both.
   */
  const closeup = (b?: Box): Closeup | undefined => {
    const boxes = b ? [b] : hot;
    if (!boxes.length) return undefined;
    // In frame pixels, relative to the clip.
    const xs = boxes.flatMap((r) => [r.x * image.w + image.x - clip.x, (r.x + r.w) * image.w + image.x - clip.x]);
    const ys = boxes.flatMap((r) => [r.y * drawnH + image.y - clip.y, (r.y + r.h) * drawnH + image.y - clip.y]);
    const [mx0, mx1, my0, my1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const pad = 40;
    let w = Math.max(220, mx1 - mx0 + pad * 2);
    let h = Math.max(140, my1 - my0 + pad * 2);
    w = Math.min(w, clip.w);
    h = Math.min(h, clip.h);
    const x = Math.min(Math.max(0, (mx0 + mx1) / 2 - w / 2), clip.w - w);
    const y = Math.min(Math.max(0, (my0 + my1) / 2 - h / 2), clip.h - h);
    // Sharp enough to be shown large in the QA lens.
    const out = Math.min(1, 640 / w);
    const one = (draw: (ctx: CanvasRenderingContext2D) => void) => {
      const c = document.createElement("canvas");
      c.width = Math.round(w * out);
      c.height = Math.round(h * out);
      const ctx = c.getContext("2d")!;
      draw(ctx);
      ctx.strokeStyle = "#E11D48";
      ctx.lineWidth = 3;
      ctx.strokeRect((mx0 - x - 4) * out, (my0 - y - 4) * out, (mx1 - mx0 + 8) * out, (my1 - my0 + 8) * out);
      return c.toDataURL("image/jpeg", 0.88);
    };
    return {
      expectedUrl: one((ctx) => ctx.drawImage(full, x, y, w, h, 0, 0, w * out, h * out)),
      actualUrl: one((ctx) => ctx.drawImage(frame, clip.x + x, clip.y + y, w, h, 0, 0, w * out, h * out)),
      // The red difference map is drawn at the comparison scale; crop the same spot from it.
      diffUrl: one((ctx) => ctx.drawImage(diff, x * k, y * k, w * k, h * k, 0, 0, w * out, h * out)),
    };
  };

  return { match: total ? 1 - wrong / total : 1, tinted: counted ? tinted / counted : 0, actualUrl: actual.toDataURL("image/jpeg", 0.8), diffUrl: diff.toDataURL("image/jpeg", 0.8), expectedUrl: expected.toDataURL("image/jpeg", 0.8), hot, changedIn, closeup };
}

/** How many separate changes: touching changed cells count as one area. */
function areas(points: { x: number; y: number }[], gapX: number, gapY: number): number {
  const parent = points.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (let i = 0; i < points.length; i++)
    for (let j = i + 1; j < points.length; j++)
      if (Math.abs(points[i].x - points[j].x) <= gapX && Math.abs(points[i].y - points[j].y) <= gapY) parent[find(i)] = find(j);
  return new Set(points.map((_, i) => find(i))).size;
}

/** Describe where the hot cells are: by tagged element if possible, else by area of the screen. */
function describeHot(hot: Rect[], elements: UIElement[]): string {
  const names: string[] = [];
  for (const el of elements) {
    if (hot.some((h) => overlap(h, el.box) > 0) && !names.includes(el.label)) names.push(el.label);
  }
  const loose = hot.filter((h) => !elements.some((el) => overlap(h, el.box) > 0));
  if (loose.length >= 2 || !names.length) {
    const y = (loose.length ? loose : hot).reduce((sum, h) => sum + h.y + h.h / 2, 0) / (loose.length || hot.length);
    names.push(y < 0.33 ? "the top of the screen" : y > 0.66 ? "the bottom of the screen" : "the middle of the screen");
  }
  return names.slice(0, 4).join(", ") + (names.length > 4 ? ` and ${names.length - 4} more` : "");
}

/* ------------------------------------------------------------------ */
/* Which frames to sample.                                              */
/* ------------------------------------------------------------------ */

type Sample = { sceneIndex: number; view: "full" | "zoomed" | "filmed"; local: number; global: number };

/** The hands-on shot a step is showing, if its film is ready. */
const filmedHands = (project: Project, scene: Scene) =>
  scene.type === "step" && scene.handsId ? project.hands.find((h) => h.id === scene.handsId && h.composite && h.src && h.track) : undefined;

function pickSamples(project: Project): Sample[] {
  const fps = project.format.fps;
  const last = totalFrames(project) - 1;
  const out: Sample[] = [];
  sceneFrames(project).forEach(({ scene, start, frames }, sceneIndex) => {
    const add = (view: Sample["view"], local: number) => {
      const l = Math.min(frames - 1, Math.max(0, Math.round(local)));
      if (start + l <= last) out.push({ sceneIndex, view, local: l, global: start + l });
    };
    if (scene.type === "step" && filmedHands(project, scene)) {
      // A filmed step: two moments, one early and one late, wherever the hand happens to be.
      // Three moments, so a hand covering part of the screen at one moment cannot hide a change everywhere.
      add("filmed", frames * 0.2);
      add("filmed", frames * 0.5);
      add("filmed", frames * 0.85);
    } else if (scene.type === "step") {
      // Stay clear of the finger marker, which is drawn over the UI on purpose.
      const tapAt = scene.tap ? Math.round(scene.tap.atSec * fps) : frames;
      const beforeTap = tapAt - 12;
      const move = scene.focus?.move ?? "push";
      if (scene.focus && move === "push") {
        add("full", Math.min(fps * 0.7 - 1, beforeTap));
        add("zoomed", Math.min(beforeTap, frames - fps * 0.5 - 2));
      } else if (scene.focus && move === "pull") {
        // Close up before the pull starts, then the whole screen once it has settled.
        add("zoomed", Math.min(fps * 0.85, beforeTap));
        // The tap marker is drawn over the UI on purpose, so always sample before it.
        if (beforeTap > fps * 0.85 + 6) add("full", beforeTap);
      } else if (scene.focus && move === "pan") {
        // Two points on the way down the screen.
        add("zoomed", Math.min(fps * 0.9, beforeTap));
        add("zoomed", beforeTap);
      } else {
        add("full", Math.min(beforeTap, frames * 0.6));
      }
    } else if (scene.type === "reward" && scene.assetId) {
      // The last frames, once the confetti has faded.
      add("full", frames - 2);
    }
  });
  return out;
}

/* ------------------------------------------------------------------ */
/* Text check (asks the server to read text off the rendered frame).    */
/* ------------------------------------------------------------------ */

/** One spelling for look-alike characters, so quote and bullet styles do not count as differences. */
const tidy = (s: string) =>
  s
    .normalize("NFKC")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[•∙⋅・]/g, "·")
    .replace(/\s+/g, " ")
    .trim();
const digits = (s: string) => s.replace(/\D/g, "");

/** True if the words of `part` appear in `whole`, in order and unbroken. Whole words only, so "£8.00" is not inside "£18.00". */
function hasWords(whole: string, part: string): boolean {
  const w = whole.split(" ");
  const p = part.split(" ");
  if (!part || p.length > w.length) return false;
  for (let i = 0; i + p.length <= w.length; i++) if (p.every((t, j) => w[i + j] === t)) return true;
  return false;
}

async function readText(crop: HTMLCanvasElement, elements: UIElement[], clipToSource: (b: Box) => Rect): Promise<Map<string, string>> {
  const regions = elements.map((el) => {
    const r = clipToSource(el.box);
    return { id: el.id, x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.w), h: Math.round(r.h) };
  });
  const res = await fetch("/api/qa-text", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ data: crop.toDataURL("image/jpeg", 0.9).split(",")[1], mediaType: "image/jpeg", width: crop.width, height: crop.height, regions }),
  });
  const json = await res.json().catch(() => null);
  if (!res.ok || !json?.reads) throw new Error(json?.message ?? "The text check could not run.");
  return new Map((json.reads as { id: string; text: string }[]).map((r) => [r.id, r.text]));
}

/* ------------------------------------------------------------------ */
/* Caption fit.                                                         */
/* ------------------------------------------------------------------ */

function wrappedLines(text: string, font: string, maxWidth: number): number {
  const ctx = document.createElement("canvas").getContext("2d")!;
  ctx.font = font;
  let lines = 1;
  let line = "";
  for (const word of text.split(/\s+/)) {
    const next = line ? `${line} ${word}` : word;
    if (ctx.measureText(next).width > maxWidth && line) {
      lines++;
      line = word;
    } else line = next;
  }
  return lines;
}

/* ------------------------------------------------------------------ */
/* Run everything.                                                      */
/* ------------------------------------------------------------------ */

/**
 * QA for a filmed (hands-on) step. The screen is tilted and may be partly
 * covered by a finger, so we use the corners recorded when the clip was
 * tracked: flatten the screen out of the rendered frame and compare it with
 * the original screenshot, skipping points the hand covers in the raw clip.
 */
async function checkFilmed(project: Project, sample: Sample, frameResult: { canvas(): Promise<OffscreenCanvas> }, hands: Hands, asset: Asset, shotUrl: string, rep: SceneReport) {
  const W = project.format.width,
    H = project.format.height,
    fps = project.format.fps;
  const track = hands.track!;
  const t = sample.local / fps;
  const base = Math.min(track.corners.length - 1, Math.max(0, Math.floor(t * track.fps)));
  // The same push-in on the phone that the composite used.
  const framing = clipFraming(track, W, H);
  const { s, ox, oy } = framing;

  const frameCanvas = await frameResult.canvas();
  const frame = frameCanvas.getContext("2d")!.getImageData(0, 0, W, H);
  const img = await loadImage(shotUrl);
  const sc = document.createElement("canvas");
  sc.width = img.naturalWidth;
  sc.height = img.naturalHeight;
  sc.getContext("2d")!.drawImage(img, 0, 0);
  const shot = sc.getContext("2d")!.getImageData(0, 0, sc.width, sc.height);

  // The player may show the film one frame either side of this moment, so rebuild those
  // too and keep the best: a real change shows in all of them, a timing offset in only some.
  let best: { result: ReturnType<typeof compareScreen>; Q: Quad } | null = null;
  for (const j of [base, base - 1, base + 1]) {
    const q = track.corners[j];
    if (j < 0 || j >= track.corners.length || !q) continue;
    const Q = q.map(([x, y]) => [x * s + ox, y * s + oy]) as Quad;
    const raw = await clipFrameAt(hands.src!, (j + 0.5) / track.fps, W, H, framing);
    const result = compareScreen(frame, raw, Q, shot);
    if (!best || result.hot.length < best.result.hot.length || (result.hot.length === best.result.hot.length && result.match > best.result.match)) best = { result, Q };
  }
  if (!best) throw new Error("no screen corners for this moment.");
  const { result, Q } = best;

  // Thumbnails: the screen area of the frame, and the same with every mismatch marked.
  const xs = Q.map((p) => p[0]),
    ys = Q.map((p) => p[1]);
  const bx = Math.max(0, Math.floor(Math.min(...xs)) - 12),
    by = Math.max(0, Math.floor(Math.min(...ys)) - 12);
  const bw = Math.min(W, Math.ceil(Math.max(...xs)) + 12) - bx,
    bh = Math.min(H, Math.ceil(Math.max(...ys)) + 12) - by;
  const k = Math.min(1, 320 / bh);
  const crop = document.createElement("canvas");
  crop.width = Math.round(bw * k);
  crop.height = Math.round(bh * k);
  const cx = crop.getContext("2d")!;
  cx.drawImage(frameCanvas, bx, by, bw, bh, 0, 0, crop.width, crop.height);
  const actualUrl = crop.toDataURL("image/jpeg", 0.8);
  cx.fillStyle = "rgba(255,255,255,0.6)";
  cx.fillRect(0, 0, crop.width, crop.height);
  const fit = fitInScreen(Q, shot.width, shot.height);
  const Hs = homography(
    [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ],
    Q,
  );
  cx.fillStyle = "rgba(226,30,60,0.75)";
  for (const [u, v] of result.hot) {
    const [fx, fy] = applyH(Hs, fit.x + u * fit.w, fit.y + v * fit.h);
    cx.fillRect((fx - bx) * k - 5 * k, (fy - by) * k - 5 * k, 10 * k + 1, 10 * k + 1);
  }
  rep.frames.push({ view: "filmed", timeSec: sample.global / fps, match: result.match, actualUrl, diffUrl: crop.toDataURL("image/jpeg", 0.8), issues: areas(result.hot.map(([u, v]) => ({ x: u, y: v })), 0.06, 0.04) + (result.tinted > 0.15 ? 1 : 0) });

  const coveredPct = Math.round((100 * result.covered) / Math.max(1, result.covered + result.compared));
  const where = (() => {
    const names = asset.elements.filter((el) => result.hot.some(([u, v]) => u >= el.box.x - 0.01 && u <= el.box.x + el.box.w + 0.01 && v >= el.box.y - 0.01 && v <= el.box.y + el.box.h + 0.01)).map((el) => el.label);
    if (names.length) return names.slice(0, 4).join(", ") + (names.length > 4 ? ` and ${names.length - 4} more` : "");
    const y = result.hot.reduce((sum, h) => sum + h[1], 0) / Math.max(1, result.hot.length);
    return y < 0.33 ? "the top of the screen" : y > 0.66 ? "the bottom of the screen" : "the middle of the screen";
  })();
  const at = `${(sample.global / fps).toFixed(1)}s`;
  if (result.compared < 2000) rep.findings.push({ level: "warn", check: "pixels", message: `At ${at} the hand covers most of the screen (${coveredPct}%), so too little of the UI is visible to check.` });
  else if (result.match < 0.9) rep.findings.push({ level: "fail", check: "pixels", message: `The filmed screen at ${at} does not match your screenshot: only ${pct(result.match)} of pixels match.` });
  else if (result.tinted > 0.15) rep.findings.push({ level: "fail", check: "color", message: `The colours on the filmed screen at ${at} differ from your screenshot across ${Math.round(result.tinted * 100)}% of it.` });
  else if (result.hot.length >= 2) rep.findings.push({ level: "fail", check: "pixels", message: `The filmed screen at ${at} differs from your screenshot around: ${where}.` });
  else if (result.hot.length === 1) rep.findings.push({ level: "warn", check: "pixels", message: `One small area of the filmed screen at ${at} differs, around: ${where}.` });
  else
    rep.findings.push({ level: "pass", check: "pixels", message: `The filmed screen at ${at} matches your screenshot: ${pct(result.match)} of pixels match (${coveredPct}% covered by the hand).` });

  // Legibility on the filmed screen: the screen is smaller than the phone mockup.
  const screenH = (Math.hypot(Q[3][0] - Q[0][0], Q[3][1] - Q[0][1]) + Math.hypot(Q[2][0] - Q[1][0], Q[2][1] - Q[1][1])) / 2;
  if (sample.view === "filmed" && rep.frames.filter((f) => f.view === "filmed").length === 1) {
    for (const el of asset.elements) {
      if (!el.text || (el.kind !== "price" && el.kind !== "button")) continue;
      const px = el.box.h * screenH * fit.h;
      if (px < 18) rep.findings.push({ level: "warn", check: "legibility", message: `On the filmed screen "${el.text}" is only ${Math.round(px)}px tall and may be hard to read.` });
    }
  }
}

export async function runQa(project: Project, reference: Record<string, string>, onProgress: (label: string) => void): Promise<QaReport> {
  const scenes = sceneFrames(project);
  const assetOf = (scene: Scene) => ("assetId" in scene && scene.assetId ? project.assets.find((a) => a.id === scene.assetId) : undefined);
  const reports = new Map<number, SceneReport>();
  let stepNo = 0;
  scenes.forEach(({ scene }, i) => {
    if (scene.type === "step") stepNo++;
    if (scene.type !== "step" && !(scene.type === "reward" && scene.assetId)) return;
    reports.set(i, {
      sceneId: scene.id,
      title: scene.type === "step" ? `Step ${stepNo}: ${scene.caption}` : `Reward: ${scene.headline}`,
      frames: [],
      text: [],
      findings: ruleFindings(scene, assetOf(scene)),
    });
  });
  const general: Finding[] = [];

  // Declared size must match the real file, or the renderer would stretch it.
  for (const asset of project.assets) {
    try {
      const img = await loadImage(reference[asset.id] ?? asset.src);
      const declared = asset.width / asset.height;
      const real = img.naturalWidth / img.naturalHeight;
      if (Math.abs(declared - real) / real > 0.01)
        general.push({ level: "fail", check: "source", message: `"${asset.label || asset.id}" is declared as ${asset.width}x${asset.height} but the file is ${img.naturalWidth}x${img.naturalHeight}, so it would be stretched.` });
    } catch {
      general.push({ level: "fail", check: "source", message: `The screenshot "${asset.label || asset.id}" could not be loaded.` });
    }
  }
  if (!general.some((f) => f.check === "source"))
    general.push({ level: "pass", check: "source", message: `All ${project.assets.length} screenshot${project.assets.length === 1 ? " is" : "s are"} used at their real shape, with one uniform scale.` });

  // Captions sit above the phone. Too many lines and they slide behind it.
  for (const [i, rep] of reports) {
    const scene = scenes[i].scene;
    if (scene.type !== "step") continue;
    const px = textSize(project.brand, 76);
    const lines = wrappedLines(scene.caption, `800 ${px}px ${resolvedFamily(project.brand.font)}`, project.format.width - 140);
    if (110 + lines * px * 1.08 > PHONE.top - 10) rep.findings.push({ level: "warn", check: "caption", message: `The caption wraps to ${lines} lines and runs behind the phone. Shorten it.` });
  }

  // Text the ad itself adds on top of the UI must be readable: WCAG contrast for large, bold text (3:1).
  const contrast = (a: string, b: string) => {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
  };
  const isHex = (c: string) => /^#[0-9a-f]{6}$/i.test(c);
  const { brand } = project;
  // With an outline, the letters are read against their outline, not the colour behind them.
  const outlined = brand.outline && brand.outline.width > 0 && isHex(brand.outline.color) ? brand.outline.color : null;
  if (isHex(brand.onPrimary) && isHex(brand.primary)) {
    const r = contrast(brand.onPrimary, outlined ?? brand.primary);
    general.push(
      r < 3
        ? { level: "fail", check: "cta", message: `The CTA button text is hard to read on the button colour (contrast ${r.toFixed(1)}:1, needs 3:1). The opening and reward badge use the same pair.` }
        : { level: "pass", check: "cta", message: `The CTA button text is readable on the button (contrast ${r.toFixed(1)}:1).` },
    );
  }
  if (isHex(brand.text) && isHex(brand.background)) {
    const r = contrast(brand.text, outlined ?? brand.background);
    general.push(
      r < 3
        ? { level: "fail", check: "legibility", message: `Step captions and the end-card headline are hard to read on the background (contrast ${r.toFixed(1)}:1, needs 3:1).` }
        : { level: "pass", check: "legibility", message: `Captions and headlines are readable on the background (contrast ${r.toFixed(1)}:1).` },
    );
  }

  // CTA button colour against the app's own buttons.
  const appColors: string[] = [];
  for (const asset of project.assets) {
    for (const el of asset.elements) {
      if (el.kind !== "button") continue;
      const c = await dominantColor(reference[asset.id] ?? asset.src, el.box);
      if (c && luminance(c) < 0.7) appColors.push(c);
    }
  }
  if (appColors.length) {
    const rgb = (h: string) => [1, 3, 5].map((n) => parseInt(h.slice(n, n + 2), 16));
    const dist = (x: string, y: string) => Math.hypot(...rgb(x).map((v, n) => v - rgb(y)[n]));
    const nearest = appColors.sort((x, y) => dist(x, project.brand.primary) - dist(y, project.brand.primary))[0];
    if (dist(nearest, project.brand.primary) > 60)
      general.push({ level: "warn", check: "cta", message: `The CTA button colour ${project.brand.primary} does not match the app's own buttons (${nearest}).` });
    else general.push({ level: "pass", check: "cta", message: `The CTA button colour matches the app's own buttons (${nearest}).` });
  }

  // Render the sample frames with the same renderer the export uses.
  const samples = pickSamples(project);
  onProgress(`Rendering ${samples.length} frames`);
  const { renderFramesOnWeb } = await import("@remotion/web-renderer");
  // The ad's own typeface must be loaded before frames are drawn.
  await ensureFont(project.brand.font);
  const rendered = await renderFramesOnWeb({
    frames: samples.map((s) => s.global),
    composition: {
      id: "qa",
      component: AdVideo,
      width: project.format.width,
      height: project.format.height,
      fps: project.format.fps,
      durationInFrames: totalFrames(project),
      defaultProps: { project },
    },
    inputProps: { project },
    licenseKey: "free-license",
  });

  onProgress("Comparing with the screenshots");
  const textJobs: Promise<void>[] = [];
  const claimed = new Map<number, Set<string>>();
  for (let n = 0; n < samples.length; n++) {
    const sample = samples[n];
    const { scene, frames } = scenes[sample.sceneIndex];
    const rep = reports.get(sample.sceneIndex)!;
    const asset = assetOf(scene);
    const hands = filmedHands(project, scene);
    if (hands && asset) {
      try {
        await checkFilmed(project, sample, rendered[n], hands, asset, reference[asset.id] ?? asset.src, rep);
      } catch (err) {
        rep.findings.push({ level: "info", check: "pixels", message: `Filmed-screen check skipped: ${err instanceof Error ? err.message : "the clip could not be read."}` });
      }
      continue;
    }
    const full = screenPlacement(project, scene, sample.local, frames);
    if (!asset || !full) continue;
    // While the phone is still sliding in, part of it is off-canvas: compare only what is in frame.
    const inFrame = intersect(full.clip, { x: 0, y: 0, w: project.format.width, h: project.format.height });
    if (inFrame.w * inFrame.h < 0.3 * full.clip.w * full.clip.h) continue;
    const place = { ...full, clip: inFrame };
    if (scene.type === "reward" && scene.style !== "badge" && sample.local / project.format.fps < 2.8) {
      rep.findings.push({ level: "info", check: "pixels", message: "Pixel check skipped: the reward is too short for the confetti to clear the screen." });
      continue;
    }
    let source: HTMLImageElement;
    try {
      source = await loadImage(reference[asset.id] ?? asset.src);
    } catch {
      continue;
    }
    const frame = await rendered[n].canvas();
    const result = compare(frame, place, source, project.brand.background);
    const tintedNow = result.tinted > 0.15;
    rep.frames.push({ view: sample.view, timeSec: sample.global / project.format.fps, match: result.match, actualUrl: result.actualUrl, diffUrl: result.diffUrl, expectedUrl: result.expectedUrl, issues: (result.hot.length ? areas(result.hot, result.hot[0].w * 1.5, result.hot[0].h * 1.5) : 0) + (tintedNow ? 1 : 0) });

    const what = sample.view === "zoomed" ? "zoomed view" : "full view";
    const where = result.hot.length ? describeHot(result.hot, asset.elements) : "";
    const closeup = result.closeup();
    // Colour gets its own line: a recolour can leave every shape in place.
    if (tintedNow) rep.findings.push({ level: "fail", check: "color", message: `The colours differ from the screenshot across ${Math.round(result.tinted * 100)}% of the screen in the ${what}.`, closeup });
    else rep.findings.push({ level: "pass", check: "color", message: "The colours match the screenshot." });
    if (result.match < 0.9) rep.findings.push({ level: "fail", check: "pixels", message: `The UI does not match the screenshot in the ${what}: only ${pct(result.match)} of pixels match.`, closeup });
    else if (result.hot.length >= 12 && Math.max(...result.hot.map((h) => h.y)) - Math.min(...result.hot.map((h) => h.y)) > 0.4)
      // Changes from top to bottom: the whole screen has moved, which is what a stretch or a redraw looks like.
      rep.findings.push({ level: "fail", check: "pixels", message: `Much of the screen has moved or changed in the ${what}, from top to bottom: it looks stretched, shifted or redrawn.`, closeup });
    else if (result.hot.length >= 2) rep.findings.push({ level: "fail", check: "pixels", message: `The UI differs from the screenshot in the ${what} around: ${where}.`, closeup });
    else if (result.hot.length === 1) {
      // A wrong price is the change that matters most, and one digit only fills one cell.
      const price = asset.elements.find((el) => el.kind === "price" && overlap(result.hot[0], el.box) > 0);
      if (price) rep.findings.push({ level: "fail", check: "pixels", message: `The price "${price.text ?? price.label}" looks different from the screenshot in the ${what}.`, closeup });
      else rep.findings.push({ level: "warn", check: "pixels", message: `One small area differs from the screenshot in the ${what}, around: ${where}.`, closeup });
    } else rep.findings.push({ level: "pass", check: "pixels", message: `Layout, buttons and icons match the screenshot in the ${what} (${pct(result.match)} of pixels).` });

    // Each labelled element is read once per scene, in the first sampled frame that shows all of it.
    const drawnH = place.image.w * (source.naturalHeight / source.naturalWidth);
    const toCrop = (b: Box): Rect => ({ x: place.image.x - place.clip.x + b.x * place.image.w, y: place.image.y - place.clip.y + b.y * drawnH, w: b.w * place.image.w, h: b.h * drawnH });
    const done = (claimed.get(sample.sceneIndex) ?? claimed.set(sample.sceneIndex, new Set()).get(sample.sceneIndex))!;
    const withText = asset.elements.filter((el) => {
      if (!el.text || done.has(el.id)) return false;
      const r = toCrop(el.box);
      return r.x >= 2 && r.y >= 2 && r.x + r.w <= place.clip.w - 2 && r.y + r.h <= place.clip.h - 2;
    });
    for (const el of withText) done.add(el.id);
    if (withText.length) {
      // Full-resolution crop of the phone screen for reading.
      const crop = document.createElement("canvas");
      crop.width = Math.round(place.clip.w);
      crop.height = Math.round(place.clip.h);
      crop.getContext("2d")!.drawImage(frame, place.clip.x, place.clip.y, place.clip.w, place.clip.h, 0, 0, crop.width, crop.height);
      textJobs.push(
        readText(crop, withText, toCrop)
          .then((reads) => {
            for (const el of withText) {
              const read = tidy(reads.get(el.id) ?? "");
              const expected = tidy(el.text!);
              // A box often holds more text than its tag recorded (a card with several lines), or less.
              // That is the same text as long as one runs unbroken inside the other.
              const same = read === expected || (read !== "" && (hasWords(read, expected) || hasWords(expected, read)));
              if (same) {
                rep.text.push({ label: el.label, expected, read, ok: true });
                continue;
              }
              // Identical pixels cannot spell different text, so this is the reader, not the video.
              if (!result.changedIn(el.box)) {
                rep.text.push({ label: el.label, expected, read, ok: true, note: "Read differently, but the pixels here are identical to the screenshot." });
                continue;
              }
              rep.text.push({ label: el.label, expected, read, ok: false });
              const numbersDiffer = digits(read) !== digits(expected);
              rep.findings.push({
                level: numbersDiffer || el.kind === "price" ? "fail" : "warn",
                check: "text",
                message: read ? `"${el.label}" reads "${read}" in the video but "${expected}" in the screenshot.` : `"${el.label}" ("${expected}") could not be read in the video.`,
                closeup: result.closeup(el.box),
              });
            }
          })
          .catch((err) => {
            rep.findings.push({ level: "info", check: "text", message: `Text check skipped: ${err instanceof Error ? err.message : "not available."}` });
          }),
      );
    }
  }
  if (textJobs.length) {
    onProgress("Reading the text in the video");
    await Promise.all(textJobs);
  }

  const order: Record<Level, number> = { fail: 0, warn: 1, info: 2, pass: 3 };
  const list = [...reports.values()];
  for (const r of list) {
    const n = r.text.length;
    if (n && r.text.every((t) => t.ok)) r.findings.push({ level: "pass", check: "text", message: n === 1 ? "The label read from the video matches the screenshot." : `All ${n} labels and prices read from the video match the screenshot.` });
  }
  // The same finding from two sampled frames is one problem; passes of one check collapse to one line.
  for (const r of list) {
    const seen = new Set<string>();
    r.findings = r.findings.filter((f) => {
      const key = f.level === "pass" ? `pass:${f.check}` : `${f.level}:${f.message}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    // A check that failed somewhere in a scene does not also claim to pass there.
    const failed = new Set(r.findings.filter((f) => f.level === "fail" || f.level === "warn").map((f) => f.check));
    r.findings = r.findings.filter((f) => f.level !== "pass" || !failed.has(f.check));
  }
  for (const r of list) r.findings.sort((a, b) => order[a.level] - order[b.level]);
  // One problem per scene (its frames and checks are evidence for the same thing); whole-ad findings count singly.
  const worst = (fs: Finding[]) => (fs.some((f) => f.level === "fail") ? "fail" : fs.some((f) => f.level === "warn") ? "warn" : "ok");
  const groups = [...general.map((f) => worst([f])), ...list.map((r) => worst(r.findings))];
  const counts = { fail: groups.filter((g) => g === "fail").length, warn: groups.filter((g) => g === "warn").length };
  const stats = { scenes: list.length, frames: list.reduce((t, r) => t + r.frames.length, 0), texts: list.reduce((t, r) => t + r.text.length, 0), screenshots: project.assets.length };
  return { verdict: counts.fail ? "fail" : counts.warn ? "warn" : "pass", scenes: list, general, counts, stats };
}
