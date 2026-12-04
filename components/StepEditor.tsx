"use client";

import { useState, type PointerEvent } from "react";
import { ZOOM_ENABLED, visibleBox, type Asset, type StepScene } from "@/lib/template";

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const round = (v: number) => Math.round(v * 1000) / 1000;

/**
 * Edit one step by pointing at the real screenshot: drag the tap point or the
 * zoom point, or pick a tagged element. This is also the manual fallback when
 * vision tagging is unavailable.
 */
export default function StepEditor({ scene, asset, onChange, filmed }: { scene: StepScene; asset: Asset; onChange: (next: StepScene) => void; filmed?: boolean }) {
  const [mode, setMode] = useState<"tap" | "zoom">("tap");

  const setPoint = (x: number, y: number, scale?: number) => {
    if (mode === "tap" || !scene.focus || scene.focus.move === "pan") onChange({ ...scene, tap: { x: round(x), y: round(y), atSec: scene.tap?.atSec ?? Math.max(0.5, scene.durationSec - 0.9) } });
    else onChange({ ...scene, focus: { x: round(x), y: round(y), scale: scale ?? scene.focus.scale, move: scene.focus.move } });
  };

  const fromPointer = (e: PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    setPoint(clamp01((e.clientX - r.left) / r.width), clamp01((e.clientY - r.top) / r.height));
  };

  const view = scene.focus ? visibleBox(scene.focus) : null;
  const pct = (v: number) => `${v * 100}%`;

  const zooms = ZOOM_ENABLED && !!scene.focus && scene.focus.move !== "pan";
  const clickSets = zooms ? mode : "tap";

  return (
    <div className="stepedit">
      <div className="shotwrap">
        <div
          className="shot"
          style={{ aspectRatio: `${asset.width} / ${asset.height}` }}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            fromPointer(e);
          }}
          onPointerMove={(e) => {
            if (e.buttons === 1) fromPointer(e);
          }}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={asset.src} alt={asset.label} draggable={false} />
          {view && <div className="viewbox" style={{ left: pct(view.x), top: pct(view.y), width: pct(view.w), height: pct(view.h) }} />}
          {scene.tap && <div className="tapdot" style={{ left: pct(scene.tap.x), top: pct(scene.tap.y) }} />}
        </div>

        <div className="side">
          {filmed ? (
            <p className="hint">This step is filmed, so the camera is the film&apos;s. The red dot tells the AI where the finger taps.</p>
          ) : !ZOOM_ENABLED ? (
            <p className="hint">The whole screen is always shown, never cropped.</p>
          ) : (
            <label className="field">
              <span>Camera</span>
              <select
                value={scene.focus?.move ?? "still"}
                onChange={(e) => {
                  const move = e.target.value as "still" | "push" | "pull" | "pan";
                  const next = { ...scene };
                  if (move === "still") delete next.focus;
                  else if (move === "pan") next.focus = { x: 0.5, y: 0.5, scale: 1.3, move };
                  // Push and pull aim at the current zoom point, or the tap, or the middle of the screen.
                  else next.focus = { x: scene.focus?.move !== "pan" && scene.focus ? scene.focus.x : (scene.tap?.x ?? 0.5), y: scene.focus?.move !== "pan" && scene.focus ? scene.focus.y : (scene.tap?.y ?? 0.5), scale: scene.focus?.move === "pan" || !scene.focus ? 1.5 : scene.focus.scale, move };
                  setMode("tap");
                  onChange(next);
                }}
              >
                <option value="still">Still</option>
                <option value="push">Zoom in</option>
                <option value="pull">Zoom out</option>
              </select>
            </label>
          )}
          {zooms && !filmed && (
            <div className="modes small" role="group" aria-label="What a click on the screenshot sets">
              <button type="button" className={mode === "tap" ? "on" : ""} onClick={() => setMode("tap")}>
                Click sets the tap
              </button>
              <button type="button" className={mode === "zoom" ? "on" : ""} onClick={() => setMode("zoom")}>
                Click sets the zoom
              </button>
            </div>
          )}
          <p className="hint">
            {clickSets === "tap" ? "Click the screenshot to move the tap (red dot)." : "Click the screenshot to aim the zoom (dashed box)."}
            {scene.tap && clickSets === "tap" && (
              <>
                {" "}
                <button
                  type="button"
                  className="link"
                  onClick={() => {
                    const next = { ...scene };
                    delete next.tap;
                    onChange(next);
                  }}
                >
                  No tap
                </button>
              </>
            )}
          </p>
          {zooms && !filmed && (
            <label className="field">
              <span>How close: {scene.focus!.scale.toFixed(1)}x</span>
              <input type="range" min={1.1} max={2.5} step={0.05} value={scene.focus!.scale} onChange={(e) => onChange({ ...scene, focus: { ...scene.focus!, scale: Number(e.target.value) } })} />
            </label>
          )}
          {asset.elements.length > 0 ? (
            <details className="found">
              <summary>Things the AI found on this screen ({asset.elements.length})</summary>
              <p className="hint">Click one to aim the {clickSets === "tap" ? "tap" : "zoom"} at it.</p>
              <div className="chips">
                {asset.elements.map((el) => (
                  <button
                    key={el.id}
                    type="button"
                    title={el.text ?? el.label}
                    onClick={() =>
                      setPoint(el.box.x + el.box.w / 2, el.box.y + el.box.h / 2, Math.min(2.2, Math.max(1.2, Math.round(Math.min(0.6 / el.box.w, 0.5 / el.box.h) * 20) / 20)))
                    }
                  >
                    {el.label}
                  </button>
                ))}
              </div>
            </details>
          ) : (
            <p className="hint">The AI did not read this screen, so place the tap by hand.</p>
          )}
        </div>
      </div>
    </div>
  );
}
