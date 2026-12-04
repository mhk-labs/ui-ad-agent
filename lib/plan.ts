import { z } from "zod";
import { slotSeconds, type Structure } from "./structure";
import { MAX_HANDS, MAX_SECONDS, MIN_SECONDS, ProjectSchema, TEMPLATE_IDS, ZOOM_ENABLED, isVisible, visibleBox, type Asset, type Hands, type Box, type Brand, type Footage, type Media, type Project, type Scene, type StepScene, type TemplateId, type UIElement } from "./template";

/**
 * PLAN = the creative decisions for one ad, with no pixels and no coordinates.
 * An ad is a shot list. The AI planner returns this shape; defaultPlan() builds
 * one with no AI. assembleProject() turns either into a playable Project, so
 * the AI can only choose WHICH tagged element to zoom on or tap, never where
 * pixels go, and it only describes footage in words.
 *
 * Every shot has every field (unused ones are "") so the shape stays simple
 * for structured output.
 */
export const SHOT_TYPES = ["hook", "footage", "step", "reward", "cta"] as const;

export const ShotSchema = z.object({
  type: z.enum(SHOT_TYPES),
  /** hook headline, footage caption, step caption, reward headline or CTA headline. */
  headline: z.string(),
  /** hook or CTA second line, else "". */
  subline: z.string(),
  /** CTA button, else "". */
  buttonLabel: z.string(),
  /** Screenshot for a step or reward, else "". */
  assetId: z.string(),
  /** Element id to zoom towards, or "" for no zoom. */
  focusElementId: z.string(),
  /** Element id the finger taps, or "" for no tap. */
  tapElementId: z.string(),
  rewardStyle: z.enum(["confetti", "coins", "badge"]),
  /** For a footage shot: the clip. For any other shot: footage behind it, or "" for a plain background. */
  footagePrompt: z.string(),
  /** Seconds. Only used by the custom template; presets use fixed timings. */
  durationSec: z.number(),
  /**
   * Camera for a step: "still" (whole screen), "push" (zoom in on focusElementId),
   * "pull" (start close on focusElementId, pull back), "pan" (glide top to bottom),
   * or "auto" to let the builder vary it. Ignored for other shot types.
   */
  camera: z.enum(["auto", "still", "push", "pull", "pan"]),
  /**
   * For a step: show it as a hands-on shot, a person using the phone. This is
   * who and where (person, setting, light), never the app; "" for the phone mockup.
   */
  handsPrompt: z.string(),
  /**
   * A product update asset (media id) for the hook or the reward, else "".
   * Studio shows it; AI film films the real item from it (opening and reward).
   */
  mediaId: z.string(),
});
export type Shot = z.infer<typeof ShotSchema>;

export const AdPlanSchema = z.object({
  adName: z.string(),
  brandName: z.string(),
  motion: z.enum(["calm", "snappy", "bouncy"]),
  template: z.enum(TEMPLATE_IDS),
  /** AI film only: the one person in every shot (age, look, hair, clothes); "" otherwise. */
  cast: z.string(),
  /** The template story the plan follows (picked by the AI when the user chose "AI picks"). */
  story: z.enum(["buy", "sell", "deal", "launch"]),
  /** One sentence on why this story fits the screens and brief. */
  storyWhy: z.string(),
  shots: z.array(ShotSchema),
});
export type AdPlan = z.infer<typeof AdPlanSchema>;

/**
 * How the ad is made. "walkthrough" and "custom" are both Studio (custom is an older
 * Studio variant where the AI set the timing; a structure now sets it). "aifilm" films it.
 */
export const TEMPLATES: Record<TemplateId, { name: string; blurb: string; usesFootage: boolean }> = {
  walkthrough: {
    name: "Studio",
    blurb: "Your screenshots in a phone on a clean background, with copy, taps, camera moves and a reward, then the end card.",
    usesFootage: false,
  },
  custom: {
    name: "Studio",
    blurb: "Your screenshots in a phone on a clean background, with copy, taps, camera moves and a reward, then the end card.",
    usesFootage: false,
  },
  aifilm: {
    name: "AI film",
    blurb: "The whole ad is filmed with one AI person: an opening shot, each app step on their phone with your real screenshot, and the payoff. Then the end card.",
    usesFootage: true,
  },
};

/** What vision tagging returns for one screenshot. */
export type ScreenTag = {
  label: string;
  summary: string;
  accentColor?: string;
  primaryElementId?: string;
  elements: UIElement[];
};

/** Tidy AI or user copy: no em or en dashes, single spaces, hard length cap at a word boundary. */
export function cleanCopy(text: string, max: number): string {
  const t = text.replace(/\s*[—–]\s*/g, ", ").replace(/\s+/g, " ").trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max + 1);
  const at = cut.lastIndexOf(" ");
  return (at > max * 0.5 ? cut.slice(0, at) : t.slice(0, max)).replace(/[\s,.;:!-]+$/, "");
}

const round3 = (v: number) => Math.round(v * 1000) / 1000;
const centre = (b: Box) => ({ x: round3(b.x + b.w / 2), y: round3(b.y + b.h / 2) });
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * Zoom so the element takes about 60% of the screen width, never past its height,
 * and never so close that the element itself no longer fits (a wide input or banner).
 * Undefined when even a gentle zoom would cut it: then there is no close-up.
 */
function zoomFor(box: Box): number | undefined {
  const byWidth = 0.6 / Math.max(box.w, 0.01);
  const byHeight = 0.5 / Math.max(box.h, 0.01);
  const fits = Math.min(0.92 / Math.max(box.w, 0.01), 0.92 / Math.max(box.h, 0.01));
  const zoom = Math.min(clamp(Math.min(byWidth, byHeight), 1.2, 2.2), fits);
  return zoom < 1.15 ? undefined : Math.round(zoom * 100) / 100;
}

/** Pull the zoom back until the tap point is on screen; drop the zoom if it never is. */
function fitFocusToTap(focus: { x: number; y: number; scale: number }, tap?: { x: number; y: number }) {
  if (!tap) return focus;
  for (let scale = focus.scale; scale >= 1.15; scale = Math.round((scale - 0.1) * 100) / 100) {
    if (isVisible(tap, { ...focus, scale }, 0.04)) return { ...focus, scale };
  }
  return undefined;
}

export const DEFAULT_BRAND: Brand = {
  name: "Your app",
  primary: "#0B7A75",
  onPrimary: "#FFFFFF",
  background: "#F3EFE7",
  text: "#14201F",
};

/** Fixed timings for the preset templates. Steps share the rest so the ad lands in 15-20s. */
const PRESET_SECONDS: Record<Shot["type"], number> = { hook: 2.5, footage: 2.5, step: 3, reward: 3, cta: 3 };

type AssembleInput = {
  id: string;
  plan: AdPlan;
  assets: Asset[];
  brand: Brand;
  /** Clips the ad already has. A shot whose prompt matches one reuses it, so nothing is generated twice. */
  footage?: Footage[];
  /** Hands-on shots the ad already has, reused the same way. */
  hands?: Hands[];
  /** The cast the ad already has; its photo is kept if the description is unchanged. */
  cast?: { prompt: string; still?: string };
  /** Product update assets the user added (optional). */
  media?: Media[];
  /** The template structure to build: it decides the opening, step count, reward and every length. */
  structure?: Structure;
};

/** Seconds each slot may take in a custom ad; fitLength() then lands the total in 15-20s. */
const SLOT_RANGE: Record<Shot["type"], [number, number]> = { hook: [2, 4], footage: [2, 4], step: [2, 4.5], reward: [2.5, 4], cta: [2.5, 4] };
const quarter = (v: number) => Math.round(v * 4) / 4;

/**
 * Turn a plan into a Project in the brief's structure: whatever the plan
 * says, the ad is built as hook -> 3-4 steps -> reward -> CTA, with footage
 * only in the hook and one clip shared behind the steps. Missing slots are
 * filled with defaults. Throws if the result breaks the schema.
 */
export function assembleProject({ id, plan, assets, brand, footage = [], hands = [], cast, media = [], structure }: AssembleInput): Project {
  const byId = new Map(assets.map((a) => [a.id, a]));
  const mediaById = new Map(media.map((m) => [m.id, m]));
  // Each product asset is used at most once; AI film can only match the item from a photo.
  const usedMedia = new Set<string>();
  const takeMedia = (mediaId: string, photoOnly = false) => {
    const m = mediaById.get(mediaId);
    if (!m || usedMedia.has(m.id) || (photoOnly && m.kind !== "image")) return undefined;
    usedMedia.add(m.id);
    return m.id;
  };
  const custom = plan.template === "custom";
  // Only AI film has AI shots; the Studio templates are rendered entirely by us.
  const film = plan.template === "aifilm";
  const allowFootage = film;

  // Footage library: one clip per distinct prompt, reusing generated clips where the prompt is unchanged.
  const clips: Footage[] = [];
  const clipFor = (prompt: string, productId?: string): string | undefined => {
    const p = allowFootage ? prompt.replace(/\s+/g, " ").trim().slice(0, 600) : "";
    if (!p) return undefined;
    // A clip is the same clip only if both its words and its product are unchanged.
    const same = (c: Footage) => c.prompt === p && c.productId === productId;
    const have = clips.find(same);
    if (have) return have.id;
    const old = footage.find(same);
    let n = clips.length + 1;
    while (clips.some((c) => c.id === `f${n}`) || footage.some((c) => c.id === `f${n}` && !same(c))) n++;
    const clip: Footage = old ? { ...old } : { id: `f${n}`, prompt: p, fromCast: true, ...(productId ? { productId } : {}) };
    clips.push(clip);
    return clip.id;
  };

  // Older or hand-written plans may lack newer fields (camera, handsPrompt): fill in the defaults.
  const shots = plan.shots.map((s) => ({ ...shot(s.type), ...s }) as Shot);
  // The four slots, taken from the plan in order of appearance.
  let hookShot = shots.find((s) => s.type === "hook" || s.type === "footage") ?? shot("hook", { headline: "See it in action" });
  let stepShots = shots.filter((s) => s.type === "step" && byId.has(s.assetId)).slice(0, structure?.steps ?? 4);
  let rewardShot = shots.find((s) => s.type === "reward") ?? shot("reward", { headline: "Done!" });
  if (structure) ({ hookShot, stepShots, rewardShot } = followStructure(structure, { hookShot, stepShots, rewardShot }, assets, media, film));
  const ctaShot = shots.find((s) => s.type === "cta") ?? shot("cta", { headline: "Try it yourself", buttonLabel: "Get the app" });

  const stepSec = stepShots.length >= 4 ? 2.75 : 3;
  const slots = structure ? slotSeconds({ pace: structure.pace, steps: stepShots.length >= 4 ? 4 : 3 }) : undefined;
  const seconds = (s: Shot) => {
    // A structure sets every length from its pace.
    if (slots) return s.type === "step" ? slots.step : s.type === "reward" ? slots.reward : s.type === "cta" ? slots.cta : slots.hook;
    if (!custom) return s.type === "step" ? stepSec : PRESET_SECONDS[s.type];
    const [lo, hi] = SLOT_RANGE[s.type];
    return quarter(clamp(s.durationSec || PRESET_SECONDS[s.type], lo, hi));
  };

  const scenes: Scene[] = [];

  // Hook: a footage shot needs a clip; without one it falls back to a text card.
  // AI film: a product photo on the opening makes the filmed item the real one.
  const hookClip = clipFor(hookShot.footagePrompt, film ? takeMedia(hookShot.mediaId, true) : undefined);
  const hookMedia = film ? undefined : takeMedia(hookShot.mediaId);
  if (hookShot.type === "footage" && hookClip) {
    const caption = cleanCopy(hookShot.headline, 60);
    scenes.push({ id: "hook", type: "footage", durationSec: seconds(hookShot), footageId: hookClip, ...(caption ? { caption } : {}) });
  } else {
    const subline = cleanCopy(hookShot.subline, 80);
    scenes.push({
      id: "hook",
      type: "hook",
      durationSec: seconds({ ...hookShot, type: "hook" }),
      headline: cleanCopy(hookShot.headline, 60) || "See it in action",
      ...(subline ? { subline } : {}),
      ...(hookClip ? { footageId: hookClip } : {}),
      ...(hookMedia ? { mediaId: hookMedia } : {}),
    });
  }

  // Steps share one background clip: the first step description the plan gives.
  const stepClip = clipFor(stepShots.find((s) => s.footagePrompt.trim())?.footagePrompt ?? "");

  // Phone-in-hand shots exist only in AI film; at most MAX_HANDS per ad.
  const handsList: Hands[] = [];
  const handsFor = (prompt: string): string | undefined => {
    const p = film ? prompt.replace(/\s+/g, " ").trim().slice(0, 500) : "";
    if (!p || handsList.length >= MAX_HANDS) return undefined;
    const old = hands.find((h) => h.prompt === p);
    let n = handsList.length + 1;
    while (handsList.some((h) => h.id === `h${n}`) || hands.some((h) => h.id === `h${n}` && h.prompt !== p)) n++;
    const entry: Hands = old ? { ...old } : { id: `h${n}`, prompt: p };
    handsList.push(entry);
    return entry.id;
  };
  stepShots.forEach((s, i) => {
    const asset = byId.get(s.assetId)!;
    const find = (elId: string) => asset.elements.find((e) => e.id === elId);
    const tapEl = find(s.tapElementId);
    const focusEl = find(s.focusElementId);
    const tagged = asset.elements.length > 0;
    // Untagged screenshot: no zoom (a blind zoom would crop text at the edges)
    // and a centre tap for the user to drag onto the right button.
    const tapPoint = tapEl ? centre(tapEl.box) : tagged ? undefined : { x: 0.5, y: 0.5 };
    const durationSec = seconds(s);
    const handsId = handsFor(s.handsPrompt);
    // A hands-on step is filmed, so it has no camera move of its own.
    const prices = asset.elements.filter((e) => e.kind === "price").map((e) => e.box);
    const focus = handsId ? undefined : cameraFor(s.camera, i, focusEl?.box, tapPoint, durationSec, tagged, prices);
    scenes.push({
      id: `step${i + 1}`,
      type: "step",
      durationSec,
      assetId: asset.id,
      caption: cleanCopy(s.headline, 60) || asset.label || `Step ${i + 1}`,
      ...(focus ? { focus } : {}),
      ...(tapPoint ? { tap: { ...tapPoint, atSec: Math.max(0.5, durationSec - 0.9) } } : {}),
      transition: i === 0 ? "rise" : "slide",
      ...(stepClip && !handsId ? { footageId: stepClip } : {}),
      ...(handsId ? { handsId } : {}),
    });
  });

  const rewardClip = film ? clipFor(rewardShot.footagePrompt, takeMedia(rewardShot.mediaId, true)) : undefined;
  // Studio: a product photo or clip can be the payoff, in place of a screenshot.
  const rewardMedia = film ? undefined : takeMedia(rewardShot.mediaId);
  scenes.push({
    id: "reward",
    type: "reward",
    durationSec: seconds(rewardShot),
    // AI film: the payoff is filmed full screen, so no phone is drawn over it.
    ...(byId.has(rewardShot.assetId) && !(film && rewardClip) && !rewardMedia ? { assetId: rewardShot.assetId } : {}),
    ...(rewardMedia ? { mediaId: rewardMedia } : {}),
    headline: cleanCopy(rewardShot.headline, 40) || "Done!",
    style: rewardShot.rewardStyle,
    ...(rewardClip ? { footageId: rewardClip } : {}),
  });

  const ctaSub = cleanCopy(ctaShot.subline, 60);
  scenes.push({
    id: "cta",
    type: "cta",
    durationSec: seconds(ctaShot),
    headline: cleanCopy(ctaShot.headline, 50) || "Try it yourself",
    buttonLabel: cleanCopy(ctaShot.buttonLabel, 24) || "Get the app",
    ...(ctaSub ? { subline: ctaSub } : {}),
  });

  return ProjectSchema.parse({
    id,
    name: cleanCopy(plan.adName, 60) || "Untitled ad",
    template: plan.template,
    format: { width: 1080, height: 1920, fps: 30 },
    motion: plan.motion,
    brand: { ...brand, name: cleanCopy(plan.brandName, 30) || brand.name },
    assets,
    media,
    footage: clips.filter((c) => scenes.some((s) => s.footageId === c.id)),
    hands: handsList,
    ...(structure ? { structure: { ...structure, steps: stepShots.length >= 4 ? 4 : 3 } } : {}),
    ...(film && plan.cast.trim() ? { cast: { prompt: cleanCopy(plan.cast, 500), ...(cast?.prompt === cleanCopy(plan.cast, 500) && cast.still ? { still: cast.still } : {}) } } : {}),
    scenes: fitLength(scenes),
  });
}

/**
 * Bend whatever the plan says into the chosen structure: the opening type, the
 * exact number of steps (reusing screens if there are too few), and what the
 * reward shows. Product assets fall back to the default slots, then to text.
 */
function followStructure(
  s: Structure,
  slots: { hookShot: Shot; stepShots: Shot[]; rewardShot: Shot },
  assets: Asset[],
  media: Media[],
  film: boolean,
): { hookShot: Shot; stepShots: Shot[]; rewardShot: Shot } {
  const ok = (id: string) => media.some((m) => m.id === id);
  const fallback = defaultMediaSlots(media);
  let hookShot = { ...slots.hookShot };
  let rewardShot = { ...slots.rewardShot };
  let stepShots = [...slots.stepShots];

  // Steps: exactly the number asked for. Too few: add unused screens, then repeat with a still camera.
  const used = new Set(stepShots.map((x) => x.assetId));
  // In AI film an added step is filmed too, in a moment of its own (a shared description would share one clip).
  const filmedAs = (i: number) => (film ? `${stepShots[i % stepShots.length]?.handsPrompt || "They use their phone at home."} A moment later, from a slightly different angle.` : "");
  for (const a of assets)
    if (stepShots.length < s.steps && !used.has(a.id) && a.id !== rewardShot.assetId) stepShots.push(shot("step", { assetId: a.id, headline: a.label || "Next", camera: "auto", handsPrompt: filmedAs(stepShots.length) }));
  for (let i = 0; stepShots.length < s.steps && stepShots.length > 0; i++) stepShots.push({ ...stepShots[i % stepShots.length], camera: "still", handsPrompt: filmedAs(i) });
  stepShots.length = Math.min(stepShots.length, s.steps);

  if (!film) {
    // Opening: a text card, or a card built on the user's asset (text again if they gave none).
    const hookMedia = s.opening === "asset" ? (ok(hookShot.mediaId) ? hookShot.mediaId : fallback.hook || media[0]?.id || "") : "";
    hookShot = { ...hookShot, type: "hook", footagePrompt: "", mediaId: hookMedia };
    // Reward: the result screen, the user's product, or just the celebration.
    if (s.reward === "screen") rewardShot = { ...rewardShot, mediaId: "", assetId: assets.some((a) => a.id === rewardShot.assetId) ? rewardShot.assetId : (assets[assets.length - 1]?.id ?? "") };
    else if (s.reward === "product") {
      const pick = ok(rewardShot.mediaId) && rewardShot.mediaId !== hookMedia ? rewardShot.mediaId : [fallback.reward, ...media.map((m) => m.id)].find((m) => m && m !== hookMedia) ?? "";
      rewardShot = pick ? { ...rewardShot, mediaId: pick, assetId: "" } : { ...rewardShot, mediaId: "", assetId: rewardShot.assetId || (assets[assets.length - 1]?.id ?? "") };
    } else rewardShot = { ...rewardShot, mediaId: "", assetId: "" };
  }
  // The template's celebration, and for "Price drop" a zoom onto the price on up to two steps.
  if (s.celebrate) rewardShot = { ...rewardShot, rewardStyle: s.celebrate };
  if (s.angle === "deal" && !film) {
    let zooms = 0;
    stepShots = stepShots.map((st) => {
      const asset = assets.find((a) => a.id === st.assetId);
      const price = asset?.elements.find((e) => e.kind === "price");
      if (!asset || !price || zooms >= 2) return st;
      zooms++;
      const aimed = asset.elements.find((e) => e.id === st.focusElementId)?.kind === "price";
      return { ...st, focusElementId: aimed ? st.focusElementId : price.id, camera: "push" };
    });
  }
  return { hookShot, stepShots, rewardShot };
}

/** "auto" cameras rotate through these, so no two steps in a row move the same way. */
const CAMERA_CYCLE = ["push", "still", "pull"] as const;
type StepFocus = { x: number; y: number; scale: number; move: "push" | "pull" | "pan" };

/**
 * Turn a camera choice into a focus for one step. Every move is a uniform zoom
 * and pan of the untouched screenshot. A move that needs an element falls back
 * when there is none, and a move that would hide the tap when it happens is
 * dropped (the tap must always be seen).
 */
function cameraFor(camera: Shot["camera"], index: number, box: Box | undefined, tap: { x: number; y: number } | undefined, durationSec: number, tagged: boolean, prices: Box[] = []): StepFocus | undefined {
  // With zooms off, every step shows the whole screen.
  if (!ZOOM_ENABLED) return undefined;
  // Untagged screenshot: no zoom; a blind zoom would crop text at the edges.
  if (!tagged) return undefined;
  const choice = camera === "auto" ? CAMERA_CYCLE[index % CAMERA_CYCLE.length] : camera;
  // "Scroll down" (pan) is retired: it shows the whole screen instead.
  if (choice === "still" || choice === "pan") return undefined;
  const scale = box ? clearOfPrices(box, zoomFor(box), prices) : undefined;
  if (!box || !scale) return undefined;
  const wanted = { ...centre(box), scale };
  // Pull back ends on the whole screen, so the tap is always in view at the end.
  if (choice === "pull") return { ...wanted, move: "pull" };
  const pushed = fitFocusToTap(wanted, tap);
  return pushed ? { ...pushed, move: "push" } : undefined;
}

/**
 * Back the zoom off until no price on the screen is cut in half by the edge of the
 * view: each is either fully in (95%+) or out of it. Undefined if only no zoom works.
 */
function clearOfPrices(box: Box, scale: number | undefined, prices: Box[]): number | undefined {
  if (!scale) return undefined;
  for (let s = scale; s >= 1.15; s = Math.round((s - 0.05) * 100) / 100) {
    const v = visibleBox({ ...centre(box), scale: s });
    const cut = prices.some((p) => {
      const w = Math.max(0, Math.min(p.x + p.w, v.x + v.w) - Math.max(p.x, v.x));
      const h = Math.max(0, Math.min(p.y + p.h, v.y + v.h) - Math.max(p.y, v.y));
      const seen = (w * h) / Math.max(p.w * p.h, 1e-6);
      return seen > 0.02 && seen < 0.95;
    });
    if (!cut) return s;
  }
  return undefined;
}

const shot = (type: Shot["type"], fields: Partial<Shot> = {}): Shot => ({
  type,
  headline: "",
  subline: "",
  buttonLabel: "",
  assetId: "",
  focusElementId: "",
  tapElementId: "",
  rewardStyle: "confetti",
  footagePrompt: "",
  durationSec: PRESET_SECONDS[type],
  camera: "auto",
  handsPrompt: "",
  mediaId: "",
  ...fields,
});

/**
 * Where product update assets go when the planner is not there to choose:
 * a clip or a wide banner opens the ad, a photo is the payoff.
 */
export function defaultMediaSlots(media: Media[]): { hook: string; reward: string } {
  const wide = (m: Media) => m.width / m.height > 0.8;
  const hook = media.find((m) => m.kind === "video") ?? media.find(wide);
  const reward = media.find((m) => m !== hook && m.kind === "image" && !wide(m)) ?? media.find((m) => m !== hook && m.kind === "image");
  return { hook: hook?.id ?? "", reward: reward?.id ?? "" };
}

/**
 * No-AI plan, used when planning fails or no key is configured.
 * Works for any number of screenshots from 1 up: the last one becomes the
 * reward screen, and steps repeat screens if there are fewer than three.
 */
export function defaultPlan(assets: Asset[], brief: string, appName: string, tags: Record<string, ScreenTag | undefined> = {}, template: TemplateId = "walkthrough", media: Media[] = []): AdPlan {
  const slots = defaultMediaSlots(media);
  const name = cleanCopy(appName, 30);
  const last = assets[assets.length - 1];
  const pool = assets.length >= 4 ? assets.slice(0, -1) : assets;
  const count = Math.min(4, Math.max(3, pool.length));
  // Spread evenly across the pool so 8 screenshots still tell the whole flow.
  const picked = Array.from({ length: count }, (_, i) => (pool.length >= count ? pool[Math.round((i * (pool.length - 1)) / (count - 1))] : pool[i % pool.length]));
  const generic = ["Start here", "Find what you need", "One tap to continue", "Nearly there"];
  const firstSentence = brief.split(/(?<=[.!?])\s/)[0] ?? "";
  const hookLine = name ? `Meet ${name}` : "See it in action";
  // Without the planner, AI film still gets a simple story written from the brief.
  const film = template === "aifilm";
  const scene = cleanCopy(firstSentence || brief || `someone using ${name || "a mobile app"} in everyday life`, 200);
  const places = ["at home on the sofa", "in a bright cafe", "on the bus", "in their bedroom"];

  return {
    adName: name ? `${name} ad` : "Untitled ad",
    brandName: name || DEFAULT_BRAND.name,
    motion: "snappy",
    template,
    cast: film ? "A friendly young adult in their twenties with a warm smile, wearing a casual jumper and jeans." : "",
    story: "buy",
    storyWhy: "",
    shots: [
      film
        ? shot("footage", { headline: hookLine, footagePrompt: `They walk along a sunny street, smiling, in a moment that fits: ${scene}. Medium shot, natural light. No phone in shot.` })
        : shot("hook", { headline: hookLine, subline: firstSentence, mediaId: slots.hook }),
      ...picked.map((a, i) =>
        shot("step", {
          assetId: a.id,
          headline: tags[a.id]?.label || generic[i],
          tapElementId: tags[a.id]?.primaryElementId ?? "",
          handsPrompt: film ? `They use their phone ${places[i % places.length]}, soft natural light.` : "",
        }),
      ),
      shot("reward", {
        assetId: last?.id ?? "",
        headline: "Done!",
        footagePrompt: film ? `They react with delight to the result, in a moment that fits: ${scene}. Medium shot, soft daylight. No phone in shot.` : "",
        mediaId: slots.reward,
      }),
      shot("cta", { headline: name ? `Try ${name} today` : "Try it yourself", buttonLabel: "Get the app" }),
    ],
  };
}

/* ------------------------------------------------------------------ */
/* Iteration: revising an existing ad and editing its steps.            */
/* ------------------------------------------------------------------ */

/** The tagged element a point sits on (the smallest one, if they nest), or "". */
function elementAt(asset: Asset | undefined, point?: { x: number; y: number }): string {
  if (!asset || !point) return "";
  const hits = asset.elements.filter((e) => point.x >= e.box.x && point.x <= e.box.x + e.box.w && point.y >= e.box.y && point.y <= e.box.y + e.box.h);
  hits.sort((a, b) => a.box.w * a.box.h - b.box.w * b.box.h);
  return hits[0]?.id ?? "";
}

const steps = (p: Project) => p.scenes.filter((s): s is StepScene => s.type === "step");

/**
 * The structure an ad has now, after any edits (steps added, reward changed):
 * its saved structure's name and pace, with the slots read from the scenes.
 */
export function structureOf(p: Project): Structure | undefined {
  if (!p.structure) return undefined;
  const hook = p.scenes[0];
  const reward = p.scenes.find((s) => s.type === "reward");
  const opening = hook?.type === "footage" ? "film" : hook?.type === "hook" && hook.mediaId ? "asset" : "text";
  const rewardShows = reward?.type !== "reward" ? "screen" : p.template === "aifilm" && reward.footageId ? "film" : reward.mediaId ? "product" : reward.assetId ? "screen" : "celebration";
  return { ...p.structure, opening, reward: rewardShows, steps: p.scenes.filter((s) => s.type === "step").length >= 4 ? 4 : 3 };
}

/** Read an ad back as a plan, so the AI can be asked to revise it. */
export function currentPlan(project: Project): AdPlan {
  const asset = (id: string) => project.assets.find((a) => a.id === id);
  const prompt = (id?: string) => (id ? (project.footage.find((f) => f.id === id)?.prompt ?? "") : "");
  const handsPrompt = (id?: string) => (id ? (project.hands.find((h) => h.id === id)?.prompt ?? "") : "");
  return {
    adName: project.name,
    brandName: project.brand.name,
    motion: project.motion,
    template: project.template,
    cast: project.cast?.prompt ?? "",
    story: project.structure?.angle ?? "buy",
    storyWhy: project.structure?.why ?? "",
    shots: project.scenes.map((s) => {
      const product = s.footageId ? (project.footage.find((f) => f.id === s.footageId)?.productId ?? "") : "";
      const base = { durationSec: s.durationSec, footagePrompt: prompt(s.footageId), mediaId: product };
      if (s.type === "hook") return shot("hook", { ...base, headline: s.headline, subline: s.subline ?? "", mediaId: s.mediaId ?? product });
      if (s.type === "footage") return shot("footage", { ...base, headline: s.caption ?? "" });
      if (s.type === "step")
        return shot("step", {
          ...base,
          headline: s.caption,
          assetId: s.assetId,
          focusElementId: s.focus?.move === "pan" ? "" : elementAt(asset(s.assetId), s.focus),
          tapElementId: elementAt(asset(s.assetId), s.tap),
          camera: s.focus ? s.focus.move : "still",
          handsPrompt: handsPrompt(s.handsId),
        });
      if (s.type === "reward") return shot("reward", { ...base, headline: s.headline, assetId: s.assetId ?? "", rewardStyle: s.style, mediaId: s.mediaId ?? product });
      return shot("cta", { ...base, headline: s.headline, subline: s.subline ?? "", buttonLabel: s.buttonLabel });
    }),
  };
}

/**
 * After an AI revision, keep the user's hand-placed taps, zooms and timings on
 * every step the revision did not re-aim: same screenshot, same tap and zoom
 * targets. Only the caption and background come from the revision there.
 */
export function keepStepEdits(revised: Project, before: Project, beforePlan: AdPlan, revisedPlan: AdPlan): Project {
  const old = steps(before);
  const oldShots = beforePlan.shots.filter((s) => s.type === "step");
  const newShots = revisedPlan.shots.filter((s) => s.type === "step");
  const used = new Set<number>();
  let n = -1;
  return {
    ...revised,
    scenes: revised.scenes.map((scene) => {
      if (scene.type !== "step") return scene;
      n++;
      const want = newShots[n];
      if (!want) return scene;
      const match = oldShots.findIndex((b, i) => !used.has(i) && b.assetId === want.assetId && b.tapElementId === want.tapElementId && b.focusElementId === want.focusElementId);
      if (match < 0 || !old[match]) return scene;
      used.add(match);
      const kept: StepScene = { ...old[match], id: scene.id, caption: scene.caption, transition: scene.transition };
      if (scene.footageId) kept.footageId = scene.footageId;
      else delete kept.footageId;
      if (scene.handsId) {
        kept.handsId = scene.handsId;
        delete kept.focus;
      } else delete kept.handsId;
      return kept;
    }),
  };
}

/**
 * Step durations follow the step count so the ad stays inside 15-20s:
 * 3s each for three steps, 2.75s each for four. Only steps still on one of
 * those defaults are touched, so a timing the user set by hand is left alone.
 */
export function rebalanceSteps(scenes: Scene[]): Scene[] {
  const count = scenes.filter((s) => s.type === "step").length;
  const target = count >= 4 ? 2.75 : 3;
  return fitLength(scenes.map((s) => (s.type !== "step" || (s.durationSec !== 3 && s.durationSec !== 2.75) || s.durationSec === target ? s : setStepLength(s, target))));
}

/** Change a step's length, keeping a default tap timing in step with it. */
function setStepLength(s: StepScene, durationSec: number): StepScene {
  const tapWasDefault = s.tap && Math.abs(s.tap.atSec - (s.durationSec - 0.9)) < 0.01;
  return { ...s, durationSec, ...(s.tap ? { tap: { ...s.tap, atSec: tapWasDefault ? Math.max(0.5, durationSec - 0.9) : Math.min(s.tap.atSec, durationSec - 0.3) } } : {}) };
}

/**
 * Bring the total inside 15-20s by spreading the difference over the app
 * steps (2 to 5 seconds each). Totals already inside the range are untouched.
 */
export function fitLength(scenes: Scene[]): Scene[] {
  const total = scenes.reduce((t, s) => t + s.durationSec, 0);
  const steps = scenes.filter((s) => s.type === "step").length;
  if (!steps || (total >= MIN_SECONDS && total <= MAX_SECONDS)) return scenes;
  const goal = total > MAX_SECONDS ? MAX_SECONDS - 0.5 : MIN_SECONDS + 0.5;
  const each = (goal - total) / steps;
  return scenes.map((s) => (s.type === "step" ? setStepLength(s, quarter(clamp(s.durationSec + each, 2, 5))) : s));
}

/** Drop clips and hands-on shots no scene uses any more. */
export function pruneFootage(p: Project): Project {
  const used = new Set(p.scenes.flatMap((s) => (s.footageId ? [s.footageId] : [])));
  const usedHands = new Set(p.scenes.flatMap((s) => (s.type === "step" && s.handsId ? [s.handsId] : [])));
  const footage = p.footage.every((f) => used.has(f.id)) ? p.footage : p.footage.filter((f) => used.has(f.id));
  const hands = p.hands.every((h) => usedHands.has(h.id)) ? p.hands : p.hands.filter((h) => usedHands.has(h.id));
  return footage === p.footage && hands === p.hands ? p : { ...p, footage, hands };
}

/** In words, where on the screen a tap lands, for the video model's prompt. */
export function tapZone(tap?: { x: number; y: number }) {
  if (!tap) return "middle" as const;
  const v = tap.y < 0.36 ? "top" : tap.y > 0.64 ? "bottom" : "middle";
  const h = tap.x < 0.36 ? "left" : tap.x > 0.64 ? "right" : "";
  return (h ? `${v}-${h}` : v) as "top" | "middle" | "bottom" | "bottom-left" | "bottom-right" | "top-left" | "top-right" | "middle-left" | "middle-right";
}
