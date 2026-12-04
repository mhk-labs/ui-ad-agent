import React from "react";
import {
  AbsoluteFill,
  Img,
  Sequence,
  interpolate,
  random,
  spring,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import type { Asset, Brand, Media, Project, Scene } from "@/lib/template";
import { Video } from "@remotion/media";
import { fontStack, outlineStyle, textSize } from "@/lib/fonts";
import { PHONE, SPRINGS, deviceFor, rewardScale, stepEntrance, zoomAt, type Motion } from "./layout";


const useEnter = (motion: Motion, delay = 0) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  return spring({ frame: frame - delay, fps, config: SPRINGS[motion] });
};

/**
 * The fidelity guarantee lives here. The screenshot is drawn as-is inside a
 * box with the SAME aspect ratio as the source, and only ever receives a
 * uniform scale. No cropping to fit, no stretching, no regeneration.
 */
const PhoneScreen: React.FC<{
  asset: Asset;
  focus?: { x: number; y: number; scale: number };
  tap?: { x: number; y: number; atSec: number };
  motion: Motion;
}> = ({ asset, focus, tap, motion }) => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();
  const dev = deviceFor(asset);
  const bezel = dev.bezel;
  const { w: screenW, h: screenH } = dev.screen;
  // Uniform scale plus a clamped pan: the screenshot always fills the screen.
  const { scale, panX, panY } = zoomAt({ focus, motion, frame, fps, durationInFrames, screen: { w: screenW, h: screenH } });

  const tapFrame = tap ? Math.round(tap.atSec * fps) : -1;
  const t = frame - tapFrame;
  const fingerIn = tap ? spring({ frame: t + 10, fps, config: SPRINGS.snappy }) : 0;
  const press = tap ? interpolate(t, [0, 4, 10], [1, 0.8, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }) : 1;
  const ripple = tap ? interpolate(t, [0, 16], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }) : 0;

  return (
    <div
      data-phone=""
      style={{
        pointerEvents: "auto",
        width: dev.outer.w,
        height: dev.outer.h,
        borderRadius: dev.outerRadius,
        background: dev.kind === "browser" ? "#E9E7E2" : "#111",
        padding: bezel,
        overflow: "hidden",
        boxShadow: "0 40px 90px rgba(0,0,0,0.28)",
      }}
    >
      {dev.kind === "browser" && (
        // A plain browser-window bar: the screenshot below it is untouched.
        <div style={{ height: dev.chrome, display: "flex", alignItems: "center", gap: 12, padding: "0 22px" }}>
          {["#FF5F57", "#FEBC2E", "#28C840"].map((c) => (
            <span key={c} style={{ width: 16, height: 16, borderRadius: 8, background: c }} />
          ))}
        </div>
      )}
      <div style={{ width: screenW, height: screenH, borderRadius: dev.screenRadius, overflow: "hidden", position: "relative", background: "#fff" }}>
        <div
          style={{
            position: "absolute",
            inset: 0,
            transform: `translate(${panX}px, ${panY}px) scale(${scale})`,
            transformOrigin: "0 0",
          }}
        >
          <Img src={asset.src} style={{ width: screenW, height: screenH, display: "block" }} />
          {tap && (
            <>
              <div
                style={{
                  position: "absolute",
                  left: `${tap.x * 100}%`,
                  top: `${tap.y * 100}%`,
                  width: 220,
                  height: 220,
                  marginLeft: -110,
                  marginTop: -110,
                  borderRadius: "50%",
                  border: "6px solid rgba(255,255,255,0.9)",
                  boxShadow: "0 0 0 2px rgba(0,0,0,0.15)",
                  transform: `scale(${ripple})`,
                  opacity: t >= 0 ? 1 - ripple : 0,
                }}
              />
              <div
                style={{
                  position: "absolute",
                  left: `${tap.x * 100}%`,
                  top: `${tap.y * 100}%`,
                  width: 84,
                  height: 84,
                  marginLeft: -42,
                  marginTop: -42,
                  borderRadius: "50%",
                  background: "rgba(20,20,20,0.35)",
                  border: "4px solid rgba(255,255,255,0.95)",
                  transform: `scale(${fingerIn * press})`,
                  opacity: fingerIn,
                }}
              />
            </>
          )}
        </div>
      </div>
    </div>
  );
};

/**
 * Marks a piece of copy so the studio preview can edit it in place: a click
 * on it tells the studio which scene and which field. Plain data attributes,
 * so they change nothing in the rendered pixels or the exported video.
 */
export type EditableField = "headline" | "subline" | "caption" | "buttonLabel" | "brandName";
const editable = (sceneId: string, field: EditableField) => ({ "data-scene": sceneId, "data-field": field });

/** White text with a soft shadow, for copy that sits on top of footage. */
const ON_FOOTAGE = { color: "#FFFFFF", textShadow: "0 4px 24px rgba(0,0,0,0.55), 0 1px 3px rgba(0,0,0,0.5)" };

/**
 * AI footage behind a scene: full-bleed, muted, looped if the scene is longer
 * than the clip. A dark wash keeps copy readable. Only the world around the
 * app ever comes from the video model; the phone layer is drawn on top.
 */
const Backdrop: React.FC<{ src: string; wash: number; drift?: boolean }> = ({ src, wash, drift }) => {
  const frame = useCurrentFrame();
  const { durationInFrames } = useVideoConfig();
  // A slow push-in, so a still-looking clip still feels alive.
  const zoom = drift ? interpolate(frame, [0, durationInFrames], [1.0, 1.08]) : 1;
  return (
    <AbsoluteFill>
      <AbsoluteFill style={{ transform: `scale(${zoom})` }}>
        <Video src={src} muted loop objectFit="cover" style={{ width: "100%", height: "100%" }} />
      </AbsoluteFill>
      <AbsoluteFill style={{ background: `linear-gradient(180deg, rgba(0,0,0,${wash + 0.2}) 0%, rgba(0,0,0,${wash}) 35%, rgba(0,0,0,${wash}) 65%, rgba(0,0,0,${wash + 0.25}) 100%)` }} />
    </AbsoluteFill>
  );
};

/**
 * A product update asset from the user (banner, product photo, short clip). It is
 * not app UI, so filling the frame may crop it. Portrait photos and clips fill
 * the frame; wide or square ones sit whole on a card (MediaCard), so nothing is cut.
 */
const fillsFrame = (m: Media) => m.width / m.height <= 0.8;

const MediaFill: React.FC<{ media: Media; wash: number }> = ({ media, wash }) => {
  const frame = useCurrentFrame();
  const { durationInFrames } = useVideoConfig();
  const zoom = interpolate(frame, [0, durationInFrames], [1.0, 1.08]);
  return (
    <AbsoluteFill>
      <AbsoluteFill style={{ transform: `scale(${zoom})` }}>
        {media.kind === "video" ? (
          <Video src={media.src} muted loop objectFit="cover" style={{ width: "100%", height: "100%" }} />
        ) : (
          <Img src={media.src} style={{ width: "100%", height: "100%", objectFit: "cover" }} />
        )}
      </AbsoluteFill>
      <AbsoluteFill style={{ background: `linear-gradient(180deg, rgba(0,0,0,${wash + 0.2}) 0%, rgba(0,0,0,${wash}) 35%, rgba(0,0,0,${wash}) 65%, rgba(0,0,0,${wash + 0.25}) 100%)` }} />
    </AbsoluteFill>
  );
};

/** The whole asset, uncropped, on a rounded card that springs in. */
const MediaCard: React.FC<{ media: Media; maxW: number; maxH: number; scale: number }> = ({ media, maxW, maxH, scale }) => {
  const k = Math.min(maxW / media.width, maxH / media.height);
  const w = Math.round(media.width * k),
    h = Math.round(media.height * k);
  return (
    <div style={{ width: w, height: h, borderRadius: 44, overflow: "hidden", boxShadow: "0 40px 90px rgba(0,0,0,0.28)", border: "8px solid #FFFFFF", transform: `scale(${scale})`, background: "#FFFFFF" }}>
      {media.kind === "video" ? (
        <Video src={media.src} muted loop objectFit="cover" style={{ width: "100%", height: "100%" }} />
      ) : (
        <Img src={media.src} style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />
      )}
    </div>
  );
};

const Caption: React.FC<{ text: string; brand: Brand; motion: Motion; onFootage?: boolean; sceneId: string }> = ({ text, brand, motion, onFootage, sceneId }) => {
  const enter = useEnter(motion, 4);
  return (
    <div
      {...editable(sceneId, "caption")}
      style={{
        position: "absolute",
        top: 110,
        left: 70,
        right: 70,
        textAlign: "center",
        fontFamily: fontStack(brand.font),
        fontWeight: 800,
        ...outlineStyle(brand), fontSize: textSize(brand, 76),
        lineHeight: 1.08,
        letterSpacing: -1.5,
        color: brand.text,
        ...(onFootage ? ON_FOOTAGE : {}),
        opacity: enter,
        transform: `translateY(${(1 - enter) * 40}px)`,
      }}
    >
      {text}
    </div>
  );
};

const Confetti: React.FC<{ brand: Brand; style: "confetti" | "coins" | "badge" }> = ({ brand, style }) => {
  const frame = useCurrentFrame();
  const { width, height, fps } = useVideoConfig();
  if (style === "badge") return null;
  const colors = style === "coins" ? ["#F5B700", "#FFD84D", "#E09F00"] : [brand.primary, "#F5B700", "#EF5D60", "#4C6FFF", "#FFFFFF"];
  const t = frame / fps;
  return (
    <AbsoluteFill style={{ pointerEvents: "none" }}>
      {Array.from({ length: 70 }).map((_, i) => {
        const angle = random(`a${i}`) * Math.PI * 2;
        const speed = 600 + random(`s${i}`) * 1100;
        const x = width / 2 + Math.cos(angle) * speed * t;
        const y = height * 0.45 + Math.sin(angle) * speed * t + 900 * t * t;
        const size = 18 + random(`z${i}`) * 26;
        return (
          <div
            key={i}
            style={{
              position: "absolute",
              left: x,
              top: y,
              width: size,
              height: style === "coins" ? size : size * 0.55,
              borderRadius: style === "coins" ? "50%" : 4,
              background: colors[i % colors.length],
              transform: `rotate(${random(`r${i}`) * 360 + frame * 9}deg)`,
              opacity: interpolate(t, [0, 0.1, 2, 2.8], [0, 1, 1, 0], { extrapolateRight: "clamp" }),
            }}
          />
        );
      })}
    </AbsoluteFill>
  );
};

const SceneView: React.FC<{ scene: Scene; project: Project }> = ({ scene, project }) => {
  const { brand, motion } = project;
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const enter = useEnter(motion);
  const asset = "assetId" in scene && scene.assetId ? project.assets.find((a) => a.id === scene.assetId) : undefined;
  // Footage only shows once it has been generated; until then the scene keeps its plain background.
  const clip = scene.footageId ? project.footage.find((f) => f.id === scene.footageId)?.src : undefined;
  const media = (scene.type === "hook" || scene.type === "reward") && scene.mediaId ? project.media.find((m) => m.id === scene.mediaId) : undefined;

  if (scene.type === "footage") {
    const cap = enterAt(frame, fps, motion, 8);
    return (
      <AbsoluteFill style={{ background: brand.primary }}>
        {clip && <Backdrop src={clip} wash={0.12} drift />}
        {scene.caption && (
          <AbsoluteFill style={{ justifyContent: clip ? "flex-end" : "center", alignItems: "center", padding: clip ? "0 80px 300px" : 80 }}>
            <div
              {...editable(scene.id, "caption")}
              style={{
                fontFamily: fontStack(brand.font),
                fontWeight: 900,
                ...outlineStyle(brand), fontSize: textSize(brand, clip ? 112 : 140),
                lineHeight: 1.02,
                letterSpacing: -3,
                textAlign: "center",
                color: brand.onPrimary,
                ...(clip ? ON_FOOTAGE : {}),
                opacity: cap,
                transform: `translateY(${(1 - cap) * 50}px)`,
              }}
            >
              {scene.caption}
            </div>
          </AbsoluteFill>
        )}
      </AbsoluteFill>
    );
  }

  if (scene.type === "hook" && media && !fillsFrame(media)) {
    // A wide banner or square photo: headline above, the asset whole on a card below.
    const card = enterAt(frame, fps, motion, 6);
    return (
      <AbsoluteFill style={{ background: brand.primary, fontFamily: fontStack(brand.font), alignItems: "center" }}>
        <div {...editable(scene.id, "headline")} style={{ color: brand.onPrimary, fontWeight: 900, ...outlineStyle(brand), fontSize: textSize(brand, 118), lineHeight: 1.02, letterSpacing: -3, textAlign: "center", padding: "200px 80px 0", opacity: enter, transform: `translateY(${(1 - enter) * 30}px)` }}>
          {scene.headline}
        </div>
        {scene.subline && (
          <div {...editable(scene.id, "subline")} style={{ color: brand.onPrimary, ...outlineStyle(brand), fontSize: textSize(brand, 54), fontWeight: 600, marginTop: 30, padding: "0 90px", textAlign: "center", opacity: 0.9 * enter }}>
            {scene.subline}
          </div>
        )}
        <div style={{ position: "absolute", top: 820, left: 0, right: 0, bottom: 120, display: "flex", alignItems: "center", justifyContent: "center", transform: `translateY(${Math.sin((frame / fps) * 1.6) * 8}px)` }}>
          <MediaCard media={media} maxW={920} maxH={900} scale={0.85 + 0.15 * card} />
        </div>
      </AbsoluteFill>
    );
  }

  if (scene.type === "hook") {
    const sub = enterAt(frame, fps, motion, 10);
    const ink = clip || media ? ON_FOOTAGE : { color: brand.onPrimary };
    return (
      <AbsoluteFill style={{ background: brand.primary }}>
        {media ? <MediaFill media={media} wash={0.34} /> : clip && <Backdrop src={clip} wash={0.38} drift />}
        {/* Over a user's clip or photo the headline sits in the lower third, clear of any text the asset has. */}
        <AbsoluteFill style={{ justifyContent: media ? "flex-end" : "center", alignItems: "center", padding: media ? "0 80px 260px" : 80, fontFamily: fontStack(brand.font) }}>
          <div {...editable(scene.id, "headline")} style={{ ...ink, fontWeight: 900, ...outlineStyle(brand), fontSize: textSize(brand, 150), lineHeight: 1, letterSpacing: -4, textAlign: "center", transform: `scale(${0.7 + 0.3 * enter})`, opacity: enter }}>
            {scene.headline}
          </div>
          {scene.subline && (
            <div {...editable(scene.id, "subline")} style={{ ...ink, ...outlineStyle(brand), fontSize: textSize(brand, 60), fontWeight: 600, marginTop: 40, textAlign: "center", opacity: sub * 0.9, transform: `translateY(${(1 - sub) * 30}px)` }}>
              {scene.subline}
            </div>
          )}
        </AbsoluteFill>
      </AbsoluteFill>
    );
  }

  // Hands-on: a filmed person using the phone, with the untouched screenshot already placed on its screen.
  const handsClip = scene.type === "step" && scene.handsId ? project.hands.find((h) => h.id === scene.handsId)?.composite : undefined;
  if (scene.type === "step" && handsClip) {
    return (
      <AbsoluteFill style={{ background: "#000" }}>
        <Video src={handsClip} muted objectFit="cover" style={{ width: "100%", height: "100%" }} />
        {/* Darken only the band behind the caption; the phone screen below is never washed. */}
        <AbsoluteFill style={{ background: "linear-gradient(180deg, rgba(0,0,0,0.55) 0%, rgba(0,0,0,0.25) 16%, rgba(0,0,0,0) 26%)" }} />
        <Caption text={scene.caption} brand={brand} motion={motion} onFootage sceneId={scene.id} />
      </AbsoluteFill>
    );
  }

  if (scene.type === "step") {
    const { tx, ty, opacity: op } = stepEntrance(scene.transition, motion, frame, fps);
    return (
      <AbsoluteFill style={{ background: brand.background }}>
        {clip && <Backdrop src={clip} wash={0.3} />}
        <Caption text={scene.caption} brand={brand} motion={motion} onFootage={!!clip} sceneId={scene.id} />
        <div style={{ position: "absolute", top: asset ? deviceFor(asset).top : PHONE.top, left: 0, right: 0, display: "flex", justifyContent: "center", transform: `translate(${tx}px, ${ty}px)`, opacity: op, pointerEvents: "none" }}>
          {asset && <PhoneScreen asset={asset} focus={scene.focus} tap={scene.tap} motion={motion} />}
        </div>
      </AbsoluteFill>
    );
  }

  if (scene.type === "reward") {
    const pop = enterAt(frame, fps, "bouncy", 6);
    // Shrink long headlines so the badge stays above the phone and never covers the UI.
    const len = scene.headline.length;
    const badgeSize = len <= 11 ? 110 : len <= 16 ? 84 : len <= 26 ? 66 : 54;
    return (
      <AbsoluteFill style={{ background: brand.background }}>
        {/* A filmed payoff with no phone over it is the whole picture, so it is barely darkened. */}
        {clip && !media && <Backdrop src={clip} wash={asset ? 0.3 : 0.08} drift={!asset} />}
        {/* A product asset as the payoff: a clip or portrait photo fills the frame, anything else sits on a card. */}
        {media && fillsFrame(media) && <MediaFill media={media} wash={0.06} />}
        <div
          style={{
            position: "absolute",
            // A product card is centred in the space the phone would use.
            top: asset && !media ? deviceFor(asset).top : media && !fillsFrame(media) ? PHONE.top + (PHONE.height - Math.min(1200, 880 * (media.height / media.width))) / 2 : PHONE.top,
            left: 0,
            right: 0,
            display: "flex",
            justifyContent: "center",
            transform: `scale(${rewardScale(motion, frame, fps)})`,
            transformOrigin: "50% 40%",
          }}
        >
          {asset && !media && <PhoneScreen asset={asset} motion={motion} />}
          {media && !fillsFrame(media) && <MediaCard media={media} maxW={880} maxH={1200} scale={1} />}
        </div>
        <Confetti brand={brand} style={scene.style} />
        <div style={{ position: "absolute", top: 120, left: 60, right: 60, display: "flex", justifyContent: "center" }}>
          <div {...editable(scene.id, "headline")} style={{ background: brand.primary, color: brand.onPrimary, fontFamily: fontStack(brand.font), fontWeight: 900, ...outlineStyle(brand), fontSize: textSize(brand, badgeSize), lineHeight: 1.15, textAlign: "center", letterSpacing: -2, padding: "28px 64px", borderRadius: 40, transform: `scale(${pop}) rotate(-3deg)` }}>
            {scene.headline}
          </div>
        </div>
      </AbsoluteFill>
    );
  }

  const btn = enterAt(frame, fps, "bouncy", 14);
  const pulse = 1 + 0.03 * Math.sin((frame / fps) * Math.PI * 2.2);
  return (
    <AbsoluteFill style={{ background: brand.background }}>
      {clip && <Backdrop src={clip} wash={0.45} drift />}
      <AbsoluteFill style={{ justifyContent: "center", alignItems: "center", padding: 90, fontFamily: fontStack(brand.font) }}>
        <div {...editable(scene.id, "brandName")} style={{ color: clip ? "#FFFFFF" : brand.primary, ...(clip ? { textShadow: ON_FOOTAGE.textShadow } : {}), fontWeight: 900, ...outlineStyle(brand), fontSize: textSize(brand, 120), letterSpacing: -4, opacity: enter }}>
          {brand.name.toLowerCase()}
        </div>
        <div {...editable(scene.id, "headline")} style={{ color: brand.text, ...(clip ? ON_FOOTAGE : {}), fontWeight: 800, ...outlineStyle(brand), fontSize: textSize(brand, 92), lineHeight: 1.05, letterSpacing: -2, textAlign: "center", marginTop: 50, opacity: enter, transform: `translateY(${(1 - enter) * 40}px)` }}>
          {scene.headline}
        </div>
        <div {...editable(scene.id, "buttonLabel")} style={{ marginTop: 90, background: brand.primary, color: brand.onPrimary, fontWeight: 800, ...outlineStyle(brand), fontSize: textSize(brand, 64), padding: "40px 110px", borderRadius: 999, transform: `scale(${btn * pulse})` }}>
          {scene.buttonLabel}
        </div>
        {scene.subline && (
          <div {...editable(scene.id, "subline")} style={{ color: brand.text, ...(clip ? ON_FOOTAGE : {}), opacity: (clip ? 0.9 : 0.6) * enter, ...outlineStyle(brand), fontSize: textSize(brand, 44), marginTop: 44 }}>
            {scene.subline}
          </div>
        )}
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

// Plain function (not a hook) so it can be called after the scene-type branches.
function enterAt(frame: number, fps: number, motion: Motion, delay: number) {
  return spring({ frame: frame - delay, fps, config: SPRINGS[motion] });
}

export const AdVideo: React.FC<{ project: Project }> = ({ project }) => {
  const { fps } = project.format;
  const lengths = project.scenes.map((scene) => Math.max(1, Math.round(scene.durationSec * fps)));
  const starts = lengths.map((_, i) => lengths.slice(0, i).reduce((t, n) => t + n, 0));
  return (
    <AbsoluteFill style={{ background: project.brand.background }}>
      {/* Each scene mounts a second early (hidden), so its screenshot and clips are loaded before it shows. */}
      {project.scenes.map((scene, i) => (
        <Sequence key={scene.id} from={starts[i]} durationInFrames={lengths[i]} premountFor={fps}>
          <SceneView scene={scene} project={project} />
        </Sequence>
      ))}
    </AbsoluteFill>
  );
};
