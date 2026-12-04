import { z } from "zod";
import { FONT_IDS } from "./fonts";
import { StructureSchema } from "./structure";

/**
 * TEMPLATE SCHEMA
 * One ad = one Project. Everything in the app reads or writes this shape:
 *  - the video renderer plays it
 *  - the AI planner fills it in from a brief
 *  - the edit controls change it
 *  - the QA engine checks the render against it
 *
 * All positions are normalised 0..1 relative to the SOURCE screenshot,
 * so they survive any screenshot size or aspect ratio.
 */

const unit = z.number().min(0).max(1);

export const BoxSchema = z.object({ x: unit, y: unit, w: unit, h: unit });

/** A UI element detected on a screenshot (filled by vision tagging on day 2). */
export const UIElementSchema = z.object({
  id: z.string(),
  kind: z.enum(["button", "price", "text", "icon", "image", "nav", "input", "other"]),
  label: z.string(),
  /** Exact text as it appears in the source. QA compares OCR output to this. */
  text: z.string().optional(),
  box: BoxSchema,
});

/** An uploaded screenshot. Never modified, only placed and scaled uniformly. */
export const AssetSchema = z.object({
  id: z.string(),
  src: z.string(),
  width: z.number().positive(),
  height: z.number().positive(),
  label: z.string().default(""),
  elements: z.array(UIElementSchema).default([]),
});

/**
 * An optional PRODUCT UPDATE ASSET from the user: a banner, a product photo or a
 * short clip. It is never app UI, so it may be cropped to fill a frame. Studio
 * shows it in the hook or the reward; AI film films the real item from it.
 */
export const MediaSchema = z.object({
  id: z.string(),
  kind: z.enum(["image", "video"]),
  src: z.string(),
  width: z.number().positive(),
  height: z.number().positive(),
  label: z.string().default(""),
  durationSec: z.number().positive().optional(),
});

export const BrandSchema = z.object({
  name: z.string(),
  primary: z.string(),
  onPrimary: z.string(),
  background: z.string(),
  text: z.string(),
  /** Typeface for the ad's own text (never the app UI, which is in the screenshots). */
  font: z.enum(FONT_IDS).optional(),
  /** Size multiplier for the ad's own text (0.88 smaller, 1 normal, 1.12 larger). */
  textScale: z.number().min(0.8).max(1.3).optional(),
  /** Outline around the ad's own text: width in video pixels (0 = none) and colour. */
  outline: z.object({ width: z.number().min(0).max(24), color: z.string() }).optional(),
});

const duration = z.number().min(1).max(8);

/**
 * A clip from the video model. It only ever shows the world around the app
 * (people, places, products), never a phone screen or UI: the prompt is
 * written that way and the server adds the rule again. Until it is generated
 * (no src), scenes using it fall back to a plain background.
 */
export const FootageSchema = z.object({
  id: z.string(),
  prompt: z.string().min(1).max(600),
  src: z.string().optional(),
  /** AI film: made from the cast photo, so the same person appears in it. */
  fromCast: z.boolean().optional(),
  /** AI film: a product image the filmed item must match (a media id). */
  productId: z.string().optional(),
});

/** AI film: the one person who appears in every shot. Their photo is the reference for each shot. */
export const CastSchema = z.object({
  /** Who they are: age, look, hair, clothes. Never a real person. */
  prompt: z.string().min(1).max(500),
  /** The reference photo, once made. */
  still: z.string().optional(),
});

const point = z.tuple([z.number(), z.number()]);

/**
 * A HANDS-ON shot: AI video of a person using a phone whose screen is green.
 * The app screen is never generated: the browser finds the green screen in
 * every frame (the track) and places the untouched screenshot there.
 */
export const HandsSchema = z.object({
  id: z.string(),
  /** Who, where, light: the person and setting. Never the app or its UI. */
  prompt: z.string().min(1).max(500),
  /** The raw green-screen clip, once generated. */
  src: z.string().optional(),
  /** Screen corners per frame of the raw clip (pixels of the clip). */
  track: z
    .object({
      width: z.number().positive(),
      height: z.number().positive(),
      fps: z.number().positive(),
      corners: z.array(z.array(point).length(4).nullable()),
    })
    .optional(),
  /** The clip with the screenshot placed in, for this session only (a blob URL). */
  composite: z.string().optional(),
  /** Which screenshot the composite was made from, so a changed step gets a fresh one. */
  compositeFor: z.string().optional(),
});

/** Optional AI footage behind a scene, by footage id. */
const background = z.string().optional();

export const HookSceneSchema = z.object({
  id: z.string(),
  type: z.literal("hook"),
  durationSec: duration,
  headline: z.string().min(1).max(60),
  subline: z.string().max(80).optional(),
  footageId: background,
  /** A product update asset (media id) shown behind or under the headline. */
  mediaId: z.string().optional(),
});

/** A full-screen AI clip with an optional caption. Shows no app UI. */
export const FootageSceneSchema = z.object({
  id: z.string(),
  type: z.literal("footage"),
  durationSec: duration,
  footageId: z.string(),
  caption: z.string().max(60).optional(),
});

export const StepSceneSchema = z.object({
  id: z.string(),
  type: z.literal("step"),
  durationSec: duration,
  assetId: z.string(),
  caption: z.string().min(1).max(60),
  /** Where the camera pushes in. Omit for a plain full-screen view. */
  focus: z
    .object({
      x: unit,
      y: unit,
      scale: z.number().min(1).max(2.5),
      /** push: zoom in on the point. pull: start close on it, pull back. pan: glide top to bottom. */
      move: z.enum(["push", "pull", "pan"]).default("push"),
    })
    .optional(),
  /** Where the finger taps, and when (seconds into the scene). */
  tap: z.object({ x: unit, y: unit, atSec: z.number().min(0) }).optional(),
  transition: z.enum(["slide", "fade", "rise"]).default("slide"),
  footageId: background,
  /** Show this step as a hands-on shot (a person using the phone) instead of the phone mockup. */
  handsId: z.string().optional(),
});

export const RewardSceneSchema = z.object({
  id: z.string(),
  type: z.literal("reward"),
  durationSec: duration,
  assetId: z.string().optional(),
  headline: z.string().min(1).max(40),
  style: z.enum(["confetti", "coins", "badge"]).default("confetti"),
  footageId: background,
  /** A product update asset (media id) shown as the payoff, in place of a screenshot. */
  mediaId: z.string().optional(),
});

export const CtaSceneSchema = z.object({
  id: z.string(),
  type: z.literal("cta"),
  durationSec: duration,
  headline: z.string().min(1).max(50),
  buttonLabel: z.string().min(1).max(24),
  subline: z.string().max(60).optional(),
  footageId: background,
});

export const SceneSchema = z.discriminatedUnion("type", [
  HookSceneSchema,
  FootageSceneSchema,
  StepSceneSchema,
  RewardSceneSchema,
  CtaSceneSchema,
]);

/**
 * Every template has the same structure (see checkStructure). Presets fill
 * the slots a fixed way; "custom" lets the user or the AI choose each slot.
 */
/** Studio templates (walkthrough, custom) use no AI video at all. "aifilm" films the whole ad. */
export const TEMPLATE_IDS = ["walkthrough", "custom", "aifilm"] as const;
export type TemplateId = (typeof TEMPLATE_IDS)[number];

export const ProjectSchema = z.object({
  id: z.string(),
  name: z.string(),
  template: z.enum(TEMPLATE_IDS).default("walkthrough"),
  format: z.object({
    width: z.number().default(1080),
    height: z.number().default(1920),
    fps: z.number().default(30),
  }),
  motion: z.enum(["calm", "snappy", "bouncy"]).default("snappy"),
  brand: BrandSchema,
  assets: z.array(AssetSchema),
  /** Optional product update assets (images, short clips). */
  media: z.array(MediaSchema).default([]),
  footage: z.array(FootageSchema).default([]),
  hands: z.array(HandsSchema).default([]),
  cast: CastSchema.optional(),
  /** The template structure the ad was built from (opening, steps, reward, pace). */
  structure: StructureSchema.optional(),
  scenes: z.array(SceneSchema),
});

export type Box = z.infer<typeof BoxSchema>;
export type UIElement = z.infer<typeof UIElementSchema>;
export type Asset = z.infer<typeof AssetSchema>;
export type Media = z.infer<typeof MediaSchema>;
export type Brand = z.infer<typeof BrandSchema>;
export type Scene = z.infer<typeof SceneSchema>;
export type StepScene = z.infer<typeof StepSceneSchema>;
export type Footage = z.infer<typeof FootageSchema>;
export type Hands = z.infer<typeof HandsSchema>;
export type Project = z.infer<typeof ProjectSchema>;

export const totalSeconds = (p: Project) =>
  p.scenes.reduce((s, sc) => s + sc.durationSec, 0);

export const totalFrames = (p: Project) =>
  Math.max(1, Math.round(totalSeconds(p) * p.format.fps));

/**
 * The part of the screenshot that stays visible at full zoom, as a 0..1 box.
 * Mirrors the pan clamp in remotion/AdVideo.tsx (PhoneScreen).
 */
export function visibleBox(focus: { x: number; y: number; scale: number }): Box {
  const size = 1 / focus.scale;
  return {
    x: Math.min(1 - size, Math.max(0, focus.x - size / 2)),
    y: Math.min(1 - size, Math.max(0, focus.y - size / 2)),
    w: size,
    h: size,
  };
}

/**
 * What the camera shows at a moment in a step, as a zoom window. A close
 * approximation of cameraAt() in remotion/layout.ts, used for checks only.
 */
/**
 * When a "pull" camera starts pulling back, in seconds. Short steps start earlier, so
 * the pull (about 0.8s) is always over before the tap at the default time (length - 0.9s).
 */
export const pullStart = (durSec: number) => Math.min(0.9, Math.max(0.3, durSec - 1.9));

export function viewAt(focus: { x: number; y: number; scale: number; move?: "push" | "pull" | "pan" }, tSec: number, durSec: number) {
  const move = focus.move ?? "push";
  if (move === "pull") return tSec >= pullStart(durSec) + 0.8 ? { x: 0.5, y: 0.5, scale: 1 } : focus;
  if (move === "pan") {
    const size = 1 / focus.scale;
    const p = Math.min(1, Math.max(0, (tSec - 0.4) / Math.max(0.1, durSec - 1)));
    return { x: focus.x, y: size / 2 + p * (1 - size), scale: focus.scale };
  }
  return focus;
}

/** True if a point is still on screen at full zoom, with an optional safety margin. */
export function isVisible(point: { x: number; y: number }, focus: { x: number; y: number; scale: number }, margin = 0) {
  const v = visibleBox(focus);
  return point.x >= v.x + margin && point.x <= v.x + v.w - margin && point.y >= v.y + margin && point.y <= v.y + v.h - margin;
}

/**
 * Zoom in and zoom out camera moves on steps. Set to false to always show the whole screen
 * (assembler, step editor). "Scroll down" (pan) is retired: it is never chosen and not offered.
 */
export const ZOOM_ENABLED = true;

export type Issue = { level: "error" | "warn"; message: string; sceneId?: string };

/** Short text for a scene, used in lists and the timeline. */
export function sceneCopy(s: Scene): string {
  if (s.type === "step") return s.caption;
  if (s.type === "footage") return s.caption ?? "";
  return s.headline;
}

/** At most this many AI clips per ad: one for the hook, one shared behind all the app steps. */
export const MAX_CLIPS = 2;
/** At most this many hands-on steps per ad (each is a paid clip of a few minutes). */
export const MAX_HANDS = 4;
export const MIN_SECONDS = 15;
export const MAX_SECONDS = 20;

/**
 * The brief's structure, enforced for every ad and every template:
 * hook (text card or AI footage) -> 3-4 app steps -> reward -> CTA, 15-20s.
 * AI footage only in the hook and behind the steps (one shared clip), so an
 * ad never needs more than MAX_CLIPS clips. Breaking any of this is an error,
 * which blocks QA and export. Shape errors come from zod; these are on top.
 */
export function checkStructure(p: Project): Issue[] {
  const issues: Issue[] = [];
  const types = p.scenes.map((s) => s.type);
  const steps = types.filter((t) => t === "step").length;
  const secs = totalSeconds(p);

  if (!p.scenes.length) return [{ level: "error", message: "The ad has no scenes." }];
  if (types[0] !== "hook" && types[0] !== "footage") issues.push({ level: "error", message: "The ad must open on the hook: a text card or AI footage." });
  if (types.slice(1).some((t) => t === "hook" || t === "footage")) issues.push({ level: "error", message: "Only the opening scene can be a hook or footage shot." });
  if (steps < 3 || steps > 4) issues.push({ level: "error", message: `Needs 3-4 app steps, has ${steps}.` });
  if (types.filter((t) => t === "reward").length !== 1) issues.push({ level: "error", message: "Needs exactly one reward moment." });
  if (types.filter((t) => t === "cta").length !== 1) issues.push({ level: "error", message: "Needs exactly one CTA end card." });
  const order = types.map((t) => (t === "footage" ? "hook" : t));
  const expected = ["hook", ...Array(steps).fill("step"), "reward", "cta"];
  if (order.join() !== expected.join() && !issues.length) issues.push({ level: "error", message: "Scenes must run hook, then the app steps, then the reward, then the CTA." });
  if (secs < MIN_SECONDS || secs > MAX_SECONDS) issues.push({ level: "error", message: `Length is ${secs.toFixed(1)}s; it must be ${MIN_SECONDS}-${MAX_SECONDS}s. Adjust the scene lengths.` });

  const ids = new Set(p.assets.map((a) => a.id));
  const clips = new Map(p.footage.map((f) => [f.id, f]));
  const stepClips = new Set(p.scenes.flatMap((s) => (s.type === "step" && s.footageId ? [s.footageId] : [])));
  const used = new Set(p.scenes.flatMap((s) => (s.footageId ? [s.footageId] : [])));
  if (stepClips.size > 1) issues.push({ level: "error", message: "The app steps must share one footage background." });
  const film = p.template === "aifilm";
  if (!film && (p.footage.length || p.scenes.some((s) => s.footageId || (s.type === "step" && s.handsId))))
    issues.push({ level: "error", message: "AI shots belong to AI film mode. Switch this ad to AI film, or remove its AI shots." });
  if (used.size > MAX_CLIPS) issues.push({ level: "error", message: `An ad can use at most ${MAX_CLIPS} AI clips; this one uses ${used.size}.` });
  let pending = 0;
  for (const [i, s] of p.scenes.entries()) {
    if (s.type !== "footage" && (!sceneCopy(s).trim() || (s.type === "cta" && !s.buttonLabel.trim())))
      issues.push({ level: "error", message: `The ${s.type === "cta" ? "CTA" : s.type} scene is missing its text.`, sceneId: s.id });
    if ((s.type === "step" || s.type === "reward") && s.assetId && !ids.has(s.assetId))
      issues.push({ level: "error", message: "Scene points at a screenshot that is not uploaded.", sceneId: s.id });
    if (s.footageId) {
      const clip = clips.get(s.footageId);
      if (!clip) issues.push({ level: "error", message: "Scene points at an AI clip that does not exist.", sceneId: s.id });
      else if (!clip.src) pending++;
      // AI film also films the reward; the end card is always ours.
      if (i !== 0 && s.type !== "step" && !(film && s.type === "reward"))
        issues.push({ level: "error", message: "AI footage is only used in the opening, behind the app steps and, in AI film, the reward.", sceneId: s.id });
    }
    if (s.type === "step" && s.tap && s.tap.atSec >= s.durationSec)
      issues.push({ level: "warn", message: "Tap happens after the scene ends.", sceneId: s.id });
    if (s.type === "step" && s.tap && s.focus && !isVisible(s.tap, viewAt(s.focus, s.tap.atSec, s.durationSec)))
      issues.push({ level: "warn", message: "Tap point is outside the zoomed view, so the tap will not be seen.", sceneId: s.id });
  }
  const handsIds = new Set(p.hands.map((h) => h.id));
  const handsSteps = p.scenes.filter((s) => s.type === "step" && s.handsId);
  if (handsSteps.length > MAX_HANDS) issues.push({ level: "error", message: `An ad can have at most ${MAX_HANDS} filmed steps; this one has ${handsSteps.length}.` });
  let handsPending = 0;
  for (const s of handsSteps) {
    if (s.type !== "step" || !s.handsId) continue;
    if (!handsIds.has(s.handsId)) issues.push({ level: "error", message: "Step points at a filmed shot that does not exist.", sceneId: s.id });
    else if (!p.hands.find((h) => h.id === s.handsId)?.composite) handsPending++;
  }
  if (handsPending)
    issues.push({ level: "warn", message: `${handsPending} filmed step${handsPending === 1 ? " is" : "s are"} not ready yet, so ${handsPending === 1 ? "it shows" : "they show"} the phone mockup for now.` });

  // Product update assets: a scene may only point at one the ad has.
  const mediaIds = new Set(p.media.map((m) => m.id));
  for (const s of p.scenes)
    if ((s.type === "hook" || s.type === "reward") && s.mediaId && !mediaIds.has(s.mediaId))
      issues.push({ level: "error", message: "This scene shows a product asset that is no longer in the ad.", sceneId: s.id });
  if (pending) issues.push({ level: "warn", message: `${pending} scene${pending === 1 ? " uses" : "s use"} AI footage that is not ready yet, so ${pending === 1 ? "it shows" : "they show"} a plain background for now.` });
  return issues;
}
