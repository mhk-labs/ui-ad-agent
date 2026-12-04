import { toModelImage } from "./images";
import type { Asset, Project, UIElement } from "./template";

/**
 * STRESS TEST (browser-only). Makes a deliberately damaged copy of one
 * screenshot, the kind of damage an image model causes when it redraws UI,
 * so the fidelity QA has something real to catch. The original is untouched.
 */

export type StressKind = "stretch" | "recolor" | "price" | "airedraw";

export const STRESS_LABEL: Record<StressKind, string> = {
  stretch: "Stretch a screenshot",
  recolor: "Shift its colours",
  price: "Change a price",
  airedraw: "Let an AI image model redraw it (about $0.04)",
};

/** Kinds that call a paid AI model; only offered when AI video is set up. */
export const PAID_STRESS: StressKind[] = ["airedraw"];

export type Tampered = { assetId: string; url: string; note: string };

const load = (url: string) =>
  new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("image"));
    img.src = url;
  });

/** Change one digit, or swap two letters if there are no digits. */
function alter(text: string): string {
  const at = text.search(/\d/);
  if (at >= 0) return text.slice(0, at) + String((Number(text[at]) + 5) % 10) + text.slice(at + 1);
  return text.length > 2 ? text[1] + text[0] + text.slice(2) : text + "!";
}

/** The first step screenshot, and for a price change the element to rewrite on it. */
function pickTarget(project: Project, kind: StressKind): { asset: Asset; element?: UIElement } | null {
  const used = project.scenes.flatMap((s) => (s.type === "step" ? [s.assetId] : []));
  const assets = [...new Set(used)].map((id) => project.assets.find((a) => a.id === id)).filter((a): a is Asset => !!a);
  if (!assets.length) return null;
  if (kind !== "price") return { asset: assets[0] };
  const ranked = (a: Asset) => a.elements.find((e) => e.kind === "price" && /\d/.test(e.text ?? "")) ?? a.elements.find((e) => /\d/.test(e.text ?? "")) ?? a.elements.find((e) => e.text);
  for (const asset of assets) {
    const element = ranked(asset);
    if (element?.kind === "price") return { asset, element };
  }
  for (const asset of assets) {
    const element = ranked(asset);
    if (element) return { asset, element };
  }
  return null;
}

export function canStress(project: Project, kind: StressKind) {
  return pickTarget(project, kind) !== null;
}

export async function tamper(project: Project, kind: StressKind): Promise<Tampered | null> {
  const target = pickTarget(project, kind);
  if (!target) return null;
  const { asset, element } = target;
  const img = await load(asset.src);
  const W = img.naturalWidth;
  const H = img.naturalHeight;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d")!;
  const name = asset.label || "a screenshot";
  let note: string;

  if (kind === "airedraw") {
    // What the client fears: "just ask an AI to make the ad". An image model is asked to
    // recreate the screen as faithfully as it can; whatever it gets wrong, QA should name.
    const copy = await redraw(asset.src);
    try {
      const redrawn = await load(copy);
      // Placed back at the original size, as a naive pipeline would drop it into the frame.
      ctx.drawImage(redrawn, 0, 0, W, H);
      const was = W / H;
      const now = redrawn.naturalWidth / redrawn.naturalHeight;
      const squeezed = Math.abs(now / was - 1) > 0.02 ? `, and it came back ${now > was ? "wider" : "taller"} so it had to be squeezed to fit` : "";
      note = `An AI image model was asked to recreate "${name}" exactly${squeezed}.`;
    } finally {
      URL.revokeObjectURL(copy);
    }
  } else if (kind === "stretch") {
    // 8% wider than it should be, as when UI is squeezed to fit a frame.
    ctx.drawImage(img, -0.04 * W, 0, 1.08 * W, H);
    note = `"${name}" has been stretched 8% wider.`;
  } else if (kind === "recolor") {
    ctx.filter = "hue-rotate(38deg) saturate(1.3)";
    ctx.drawImage(img, 0, 0);
    note = `The colours of "${name}" have been shifted.`;
  } else {
    ctx.drawImage(img, 0, 0);
    const el = element!;
    const x = Math.floor(el.box.x * W);
    const y = Math.floor(el.box.y * H);
    const w = Math.ceil(el.box.w * W);
    const h = Math.ceil(el.box.h * H);
    const px = ctx.getImageData(x, y, w, h).data;
    // Background = most common colour in the box; ink = the colour furthest from it.
    const counts = new Map<number, number>();
    for (let i = 0; i < px.length; i += 4) {
      const key = ((px[i] >> 3) << 10) | ((px[i + 1] >> 3) << 5) | (px[i + 2] >> 3);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    const bgKey = [...counts].sort((a, b) => b[1] - a[1])[0][0];
    const bg = [((bgKey >> 10) & 31) << 3, ((bgKey >> 5) & 31) << 3, (bgKey & 31) << 3];
    let ink = bg;
    let far = -1;
    for (let i = 0; i < px.length; i += 4) {
      const d = Math.abs(px[i] - bg[0]) + Math.abs(px[i + 1] - bg[1]) + Math.abs(px[i + 2] - bg[2]);
      if (d > far) {
        far = d;
        ink = [px[i], px[i + 1], px[i + 2]];
      }
    }
    const changed = alter(el.text!);
    ctx.fillStyle = `rgb(${bg.join(",")})`;
    ctx.fillRect(x - 2, y - 2, w + 4, h + 4);
    ctx.fillStyle = `rgb(${ink.join(",")})`;
    ctx.textBaseline = "middle";
    let size = h * 1.08;
    ctx.font = `700 ${size}px "Helvetica Neue", Helvetica, Arial, sans-serif`;
    const measured = ctx.measureText(changed).width;
    if (measured > w) {
      size *= w / measured;
      ctx.font = `700 ${size}px "Helvetica Neue", Helvetica, Arial, sans-serif`;
    }
    ctx.fillText(changed, x, y + h / 2 + size * 0.04);
    note = `"${el.text}" on "${name}" has been rewritten as "${changed}".`;
  }

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) return null;
  return { assetId: asset.id, url: URL.createObjectURL(blob), note };
}

/** Have an image model recreate a screenshot (server side). Returns a blob URL of its version. */
async function redraw(src: string): Promise<string> {
  const { data, mediaType } = await toModelImage(src);
  let res: Response;
  try {
    res = await fetch("/api/redraw", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ data, mediaType }) });
  } catch {
    throw new Error("The server could not be reached.");
  }
  const json = (await res.json().catch(() => null)) as { url?: string; message?: string } | null;
  if (!res.ok || !json?.url) throw new Error(json?.message ?? "The image model could not redraw this screen.");
  // A local copy, so the canvas stays readable and QA can compare its pixels.
  const file = await fetch(json.url).then((r) => (r.ok ? r.blob() : Promise.reject(new Error("The redrawn screen could not be downloaded."))));
  return URL.createObjectURL(file);
}
