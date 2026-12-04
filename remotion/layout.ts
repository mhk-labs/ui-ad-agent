import { Easing, interpolate, spring } from "remotion";
import { pullStart, type Project, type Scene } from "@/lib/template";

/**
 * Where the screenshot sits in the frame, as plain maths.
 * The renderer (AdVideo.tsx) and the fidelity QA (lib/qa.ts) both use these
 * functions, so QA knows exactly where the untouched screenshot should be and
 * can compare the rendered pixels against it.
 */

export const SPRINGS = {
  calm: { damping: 200, mass: 1, stiffness: 80 },
  snappy: { damping: 200, mass: 0.6, stiffness: 180 },
  bouncy: { damping: 11, mass: 0.7, stiffness: 150 },
} as const;

export type Motion = keyof typeof SPRINGS;

/** Phone frame geometry in composition pixels (the layout assumes a 1080x1920 canvas). */
export const PHONE = { top: 400, height: 1440, bezel: 18, maxScreenW: 900, outerRadius: 72, screenRadius: 56 };

/**
 * The device a screenshot is shown in, chosen by its shape so the frame always looks
 * intentional: a phone for phone screens, a tablet for squarer ones, a browser window
 * for wide ones. The screen has the screenshot's own aspect ratio (never cropped or
 * stretched); frames shorter than the phone area sit centred in it.
 */
export type Device = {
  kind: "phone" | "tablet" | "browser";
  bezel: number;
  outerRadius: number;
  screenRadius: number;
  /** Height of a browser window's top bar, above the screen. */
  chrome: number;
  /** Top of the frame in the video. */
  top: number;
  screen: { w: number; h: number };
  outer: { w: number; h: number };
};

const DEVICES = {
  phone: { bezel: PHONE.bezel, outerRadius: PHONE.outerRadius, screenRadius: PHONE.screenRadius, chrome: 0, maxW: PHONE.maxScreenW },
  tablet: { bezel: 14, outerRadius: 40, screenRadius: 24, chrome: 0, maxW: 900 },
  browser: { bezel: 0, outerRadius: 22, screenRadius: 0, chrome: 52, maxW: 980 },
} as const;

export function deviceFor(asset: { width: number; height: number }): Device {
  const aspect = asset.width / asset.height;
  const kind = aspect <= 0.62 ? "phone" : aspect <= 1.15 ? "tablet" : "browser";
  const d = DEVICES[kind];
  let h = PHONE.height - d.bezel * 2 - d.chrome;
  let w = h * aspect;
  if (w > d.maxW) {
    w = d.maxW;
    h = w / aspect;
  }
  const outer = { w: w + d.bezel * 2, h: h + d.bezel * 2 + d.chrome };
  const top = kind === "phone" ? PHONE.top : PHONE.top + (PHONE.height - outer.h) / 2;
  return { kind, bezel: d.bezel, outerRadius: d.outerRadius, screenRadius: d.screenRadius, chrome: d.chrome, top, screen: { w, h }, outer };
}

/** Size of the screen for a screenshot: same aspect ratio as the source, never cropped to fit. */
export function screenSize(asset: { width: number; height: number }) {
  return deviceFor(asset).screen;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * Uniform zoom and pan of the screenshot inside the phone screen.
 * The pan is clamped so the screenshot always fills the screen.
 */
export type CameraFocus = { x: number; y: number; scale: number; move?: "push" | "pull" | "pan" };

/**
 * Where the camera looks at one frame of a step: a uniform scale and the
 * point (0..1 of the screenshot) at the centre of the view.
 *  - push: starts on the whole screen, pushes in on the focus, eases back out at the end.
 *  - pull: starts close on the focus and pulls back to the whole screen.
 *  - pan:  slightly zoomed, glides from the top of the screen to the bottom, like scrolling.
 */
export function cameraAt(focus: CameraFocus, motion: Motion, frame: number, fps: number, durationInFrames: number) {
  const move = focus.move ?? "push";
  if (move === "pull") {
    const k = 1 - spring({ frame: frame - fps * pullStart(durationInFrames / fps), fps, config: SPRINGS[motion] });
    return { scale: 1 + (focus.scale - 1) * k, cx: focus.x, cy: focus.y };
  }
  if (move === "pan") {
    const scale = 1 + (focus.scale - 1) * spring({ frame, fps, config: SPRINGS.snappy });
    const size = 1 / scale;
    const p = interpolate(frame, [fps * 0.4, Math.max(fps * 0.5, durationInFrames - fps * 0.6)], [0, 1], {
      extrapolateLeft: "clamp",
      extrapolateRight: "clamp",
      easing: Easing.inOut(Easing.ease),
    });
    return { scale, cx: focus.x, cy: size / 2 + p * (1 - size) };
  }
  const zoomIn = spring({ frame: frame - fps * 0.7, fps, config: SPRINGS[motion] });
  const zoomOut = spring({ frame: frame - (durationInFrames - fps * 0.5), fps, config: SPRINGS.snappy });
  return { scale: 1 + (focus.scale - 1) * (zoomIn - zoomOut), cx: focus.x, cy: focus.y };
}

export function zoomAt(opts: {
  focus?: CameraFocus;
  motion: Motion;
  frame: number;
  fps: number;
  durationInFrames: number;
  screen: { w: number; h: number };
}) {
  const { focus, motion, frame, fps, durationInFrames, screen } = opts;
  if (!focus) return { scale: 1, panX: 0, panY: 0 };
  const { scale, cx, cy } = cameraAt(focus, motion, frame, fps, durationInFrames);
  // Uniform scale only, and the pan is clamped so the screenshot always fills the screen.
  return {
    scale,
    panX: clamp(screen.w / 2 - cx * screen.w * scale, screen.w - screen.w * scale, 0),
    panY: clamp(screen.h / 2 - cy * screen.h * scale, screen.h - screen.h * scale, 0),
  };
}

/** How a step's phone enters: an offset in pixels and an opacity. */
export function stepEntrance(transition: "slide" | "fade" | "rise", motion: Motion, frame: number, fps: number) {
  const enter = spring({ frame, fps, config: SPRINGS[motion] });
  return {
    tx: transition === "slide" ? (1 - enter) * 1100 : 0,
    ty: transition === "rise" ? (1 - enter) * 1400 : 0,
    opacity: transition === "fade" ? enter : 1,
  };
}

/** The reward phone settles from 94% to full size around a point 40% down its height. */
export function rewardScale(motion: Motion, frame: number, fps: number) {
  return 0.94 + 0.06 * spring({ frame, fps, config: SPRINGS[motion] });
}

export type Rect = { x: number; y: number; w: number; h: number };

/** Each scene with its first frame and length in frames, matching the renderer's sequencing. */
export function sceneFrames(project: Project) {
  let start = 0;
  return project.scenes.map((scene) => {
    const frames = Math.max(1, Math.round(scene.durationSec * project.format.fps));
    const entry = { scene, start, frames };
    start += frames;
    return entry;
  });
}

/**
 * For a scene that shows a screenshot: the visible screen area (clip) and where
 * the whole screenshot lands (image), both in composition pixels, at a
 * scene-local frame. The image rect assumes the asset's declared aspect ratio.
 */
export function screenPlacement(project: Project, scene: Scene, frame: number, frames: number): { clip: Rect; image: Rect; opacity: number; radius: number } | null {
  if (scene.type !== "step" && scene.type !== "reward") return null;
  // A hands-on step that is showing its clip is checked separately (lib/qa.ts), along its tracked screen.
  if (scene.type === "step" && scene.handsId && project.hands.find((h) => h.id === scene.handsId)?.composite) return null;
  const asset = project.assets.find((a) => a.id === scene.assetId);
  if (!asset) return null;
  const { fps, width } = project.format;
  const dev = deviceFor(asset);
  const screen = dev.screen;
  const outerH = dev.outer.h;
  const x0 = (width - dev.outer.w) / 2 + dev.bezel;
  const y0 = dev.top + dev.chrome + dev.bezel;
  const radius = dev.screenRadius;

  if (scene.type === "step") {
    const { tx, ty, opacity } = stepEntrance(scene.transition, project.motion, frame, fps);
    const zoom = zoomAt({ focus: scene.focus, motion: project.motion, frame, fps, durationInFrames: frames, screen });
    const clip = { x: x0 + tx, y: y0 + ty, w: screen.w, h: screen.h };
    return { clip, image: { x: clip.x + zoom.panX, y: clip.y + zoom.panY, w: screen.w * zoom.scale, h: screen.h * zoom.scale }, opacity, radius };
  }

  const s = rewardScale(project.motion, frame, fps);
  const ox = width / 2;
  const oy = dev.top + outerH * 0.4;
  const clip = { x: ox + (x0 - ox) * s, y: oy + (y0 - oy) * s, w: screen.w * s, h: screen.h * s };
  return { clip, image: clip, opacity: 1, radius: radius * s };
}
