import type { Box } from "./template";

/** Browser-only helpers for uploaded screenshots. The original file is never changed. */

export const MAX_UPLOADS = 8;
export const MAX_FILE_BYTES = 10 * 1024 * 1024;
const TYPES = ["image/png", "image/jpeg", "image/webp"];

export type LoadedImage = { url: string; width: number; height: number };

const loadElement = (url: string) =>
  new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("decode"));
    img.src = url;
  });

/** Check a dropped file and read its real pixel size. Throws a user-facing message. */
export async function loadUpload(file: File): Promise<LoadedImage> {
  if (!TYPES.includes(file.type)) throw new Error(`${file.name}: use a PNG, JPEG or WebP image.`);
  if (file.size > MAX_FILE_BYTES) throw new Error(`${file.name}: larger than 10 MB.`);
  const url = URL.createObjectURL(file);
  try {
    const img = await loadElement(url);
    if (img.naturalWidth < 100 || img.naturalHeight < 100) throw new Error(`${file.name}: too small to use as a screenshot.`);
    return { url, width: img.naturalWidth, height: img.naturalHeight };
  } catch (err) {
    URL.revokeObjectURL(url);
    throw err instanceof Error && err.message !== "decode" ? err : new Error(`${file.name}: could not be opened as an image.`);
  }
}

/**
 * A downsized JPEG copy for the vision model only (long edge 1568px, well under
 * the request size limit). The ad itself always uses the original file.
 */
export async function toModelImage(url: string): Promise<{ data: string; mediaType: "image/jpeg"; width: number; height: number }> {
  const img = await loadElement(url);
  const scale = Math.min(1, 1568 / Math.max(img.naturalWidth, img.naturalHeight));
  const width = Math.round(img.naturalWidth * scale);
  const height = Math.round(img.naturalHeight * scale);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(img, 0, 0, width, height);
  const data = canvas.toDataURL("image/jpeg", 0.88).split(",")[1];
  return { data, mediaType: "image/jpeg", width, height };
}

/** Most common colour inside a box of the real screenshot, as #RRGGBB. */
export async function dominantColor(url: string, box: Box): Promise<string | null> {
  try {
    const img = await loadElement(url);
    const w = 48;
    const h = 24;
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(img, box.x * img.naturalWidth, box.y * img.naturalHeight, box.w * img.naturalWidth, box.h * img.naturalHeight, 0, 0, w, h);
    const px = ctx.getImageData(0, 0, w, h).data;
    const buckets = new Map<number, { n: number; r: number; g: number; b: number }>();
    for (let i = 0; i < px.length; i += 4) {
      const key = ((px[i] >> 4) << 8) | ((px[i + 1] >> 4) << 4) | (px[i + 2] >> 4);
      const b = buckets.get(key) ?? { n: 0, r: 0, g: 0, b: 0 };
      b.n++;
      b.r += px[i];
      b.g += px[i + 1];
      b.b += px[i + 2];
      buckets.set(key, b);
    }
    let best: { n: number; r: number; g: number; b: number } | null = null;
    for (const b of buckets.values()) if (!best || b.n > best.n) best = b;
    if (!best) return null;
    const hex = (v: number) => Math.round(v / best!.n).toString(16).padStart(2, "0");
    return `#${hex(best.r)}${hex(best.g)}${hex(best.b)}`.toUpperCase();
  } catch {
    return null;
  }
}

/** Relative luminance 0..1 of a #RRGGBB colour. */
export function luminance(hex: string): number {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}

/* ---------- product update assets (optional images and short clips) ---------- */

export const MAX_MEDIA = 4;
export const MAX_CLIP_BYTES = 30 * 1024 * 1024;
export const MAX_CLIP_SECONDS = 20;
const CLIP_TYPES = ["video/mp4", "video/webm", "video/quicktime"];

export type LoadedMedia = { url: string; kind: "image" | "video"; width: number; height: number; durationSec?: number };

/** Check a product image or clip and read its size (and length). Throws a user-facing message. */
export async function loadMedia(file: File): Promise<LoadedMedia> {
  if (TYPES.includes(file.type)) {
    const img = await loadUpload(file);
    return { ...img, kind: "image" };
  }
  if (!CLIP_TYPES.includes(file.type)) throw new Error(`${file.name}: use a PNG, JPEG or WebP image, or an MP4, WebM or MOV clip.`);
  if (file.size > MAX_CLIP_BYTES) throw new Error(`${file.name}: clips can be up to 30 MB.`);
  const url = URL.createObjectURL(file);
  try {
    const v = await loadVideo(url);
    if (!v.videoWidth || !v.videoHeight) throw new Error(`${file.name}: this clip could not be played in the browser. Try an MP4.`);
    if (v.duration > MAX_CLIP_SECONDS + 0.5) throw new Error(`${file.name}: clips can be up to ${MAX_CLIP_SECONDS} seconds (this one is ${Math.round(v.duration)}).`);
    return { url, kind: "video", width: v.videoWidth, height: v.videoHeight, durationSec: Math.round(v.duration * 10) / 10 };
  } catch (err) {
    URL.revokeObjectURL(url);
    throw err instanceof Error && err.message !== "decode" ? err : new Error(`${file.name}: could not be opened as a clip. Try an MP4.`);
  }
}

const loadVideo = (url: string) =>
  new Promise<HTMLVideoElement>((resolve, reject) => {
    const v = document.createElement("video");
    v.muted = true;
    v.preload = "auto";
    v.onloadeddata = () => resolve(v);
    v.onerror = () => reject(new Error("decode"));
    v.src = url;
  });

/** A small JPEG of a product asset for the planner to look at (a clip gives its middle frame). */
export async function mediaThumb(m: { kind: "image" | "video"; src: string }): Promise<{ data: string; mediaType: "image/jpeg" }> {
  let source: CanvasImageSource, w: number, h: number;
  if (m.kind === "image") {
    const img = await loadElement(m.src);
    [source, w, h] = [img, img.naturalWidth, img.naturalHeight];
  } else {
    const v = await loadVideo(m.src);
    await new Promise<void>((resolve) => {
      v.onseeked = () => resolve();
      v.currentTime = Math.min(v.duration / 2, 3);
    });
    [source, w, h] = [v, v.videoWidth, v.videoHeight];
  }
  const scale = Math.min(1, 768 / Math.max(w, h));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(w * scale);
  canvas.height = Math.round(h * scale);
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  return { data: canvas.toDataURL("image/jpeg", 0.85).split(",")[1], mediaType: "image/jpeg" };
}
