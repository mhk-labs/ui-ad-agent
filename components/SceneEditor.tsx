"use client";

import { useState } from "react";
import type { ClipJob } from "@/lib/clips";
import { cleanCopy } from "@/lib/plan";
import type { Asset, Footage, Hands, Media, Scene, StepScene } from "@/lib/template";
import StepEditor from "./StepEditor";

export type CopyOption = { headline: string; subline: string; buttonLabel: string };


/** What a scene's footage controls need from the studio. */
export type FootageControls = {
  available: boolean;
  costPerClip: string;
  clipFor: (id?: string) => Footage | undefined;
  jobFor: (id?: string) => ClipJob | undefined;
  /** How many scenes use this clip. */
  usedBy: (id?: string) => number;
  /** Set or clear (null) the footage prompt for one scene. */
  setPrompt: (sceneId: string, prompt: string | null) => void;
  generate: (footageId: string) => void;
  /** Resume waiting for a job that timed out. Free: nothing is resubmitted. */
  checkAgain: (footageId: string) => void;
  /* Hands-on shots */
  costPerHands: string;
  handsFor: (id?: string) => Hands | undefined;
  /** Make a step hands-on with this person and setting, or back to the phone mockup (null). */
  setHands: (sceneId: string, prompt: string | null) => void;
  generateHands: (handsId: string) => void;
  /** A starting description of the person and setting, from the brief. */
  defaultHandsPrompt: string;
  /** AI film mode: scenes are filmed. Studio mode has no AI shots, so those controls are hidden. */
  film: boolean;
};

const HANDS_STATUS = (job: ClipJob | undefined) => {
  if (!job) return null;
  if (job.state === "submitting") return "Making the photo and starting the film…";
  if (job.state === "queued") return `Queued with the video model${job.position > 0 ? ` (position ${job.position})` : ""}…`;
  if (job.state === "running") return "Filming, usually 2 to 4 minutes…";
  if (job.state === "tracking") return `Following the phone screen through the clip: ${Math.round(job.progress * 100)}%`;
  if (job.state === "compositing") return `Placing your screenshot on the screen: ${Math.round(job.progress * 100)}%`;
  return null;
};

/**
 * Hands-on: film this step as a real-looking person using the phone. The AI
 * only makes the person and a green screen; the browser places the step's
 * untouched screenshot on that screen.
 */
function HandsPanel({ scene, fx }: { scene: StepScene; fx: FootageControls }) {
  const h = fx.handsFor(scene.handsId);
  const job = fx.jobFor(scene.handsId);
  const [draft, setDraft] = useState<string | null>(null);
  const text = draft ?? h?.prompt ?? "";
  const busy = job && job.state !== "failed";
  const commit = () => {
    if (draft === null) return;
    const next = draft.trim();
    setDraft(null);
    if (next && next !== h?.prompt) fx.setHands(scene.id, next);
  };
  const state = h?.composite && !busy ? "ok" : job?.state === "failed" ? "bad" : busy || h?.src ? "busy" : "idle";
  const status = job?.state === "failed" ? job.message : HANDS_STATUS(job) ?? (h?.composite ? "Filmed, with your screenshot on the phone." : h?.src ? "Placing your screenshot…" : "Not filmed yet. Until then this step shows the phone mockup.");

  if (!scene.handsId)
    return (
      <div className="hands compact">
        <span className="hint">This step shows your screenshot in a phone mockup.</span>
        <button type="button" className="secondary small" disabled={!fx.available} onClick={() => fx.setHands(scene.id, fx.defaultHandsPrompt)}>
          Film it instead
        </button>
      </div>
    );

  return (
    <div className="hands">
      <div className="handshead">
        <strong>Filmed shot</strong>
        <span className={`chip ${state}`}>{state === "ok" ? "Ready" : state === "bad" ? "Failed" : state === "busy" ? "In progress" : "Not filmed"}</span>
      </div>
      <label className="field">
        <span>Where they are and what they do</span>
        <textarea
          value={text}
          maxLength={500}
          rows={2}
          placeholder="On the bus by the window, morning light."
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
        />
      </label>
      <p className={state === "bad" ? "err" : "hint"}>{status}</p>
      <div className="row">
        {h && job?.state === "failed" && job.requestId && (
          <button type="button" className="secondary small" onClick={() => fx.checkAgain(h.id)}>
            Check again (free)
          </button>
        )}
        {h && !busy && (
          <button type="button" className="secondary small" disabled={!fx.available || draft !== null} onClick={() => fx.generateHands(h.id)}>
            {h.src ? "Film it again" : job?.state === "failed" ? "Try again" : "Film it"} ({fx.costPerHands})
          </button>
        )}
        <button type="button" className="link" onClick={() => fx.setHands(scene.id, null)}>
          Use the phone mockup instead
        </button>
      </div>
    </div>
  );
}

/** Put one AI suggestion into a scene. Only that scene's copy fields change. */
function applyOption(scene: Scene, o: CopyOption): Scene {
  if (scene.type === "footage") {
    const caption = cleanCopy(o.headline, 60);
    const next = { ...scene };
    if (caption) next.caption = caption;
    else delete next.caption;
    return next;
  }
  if (scene.type === "step") return { ...scene, caption: cleanCopy(o.headline, 60) };
  if (scene.type === "reward") return { ...scene, headline: cleanCopy(o.headline, 40) };
  const subline = cleanCopy(o.subline, scene.type === "hook" ? 80 : 60);
  const next = { ...scene, headline: cleanCopy(o.headline, scene.type === "hook" ? 60 : 50) };
  if (subline) next.subline = subline;
  else delete next.subline;
  if (next.type === "cta" && o.buttonLabel.trim()) next.buttonLabel = cleanCopy(o.buttonLabel, 24);
  return next;
}

/** Ask the AI for three other ways to word this one scene, and apply one with a click. */
function Suggestions({ scene, onSuggest, onChange }: { scene: Scene; onSuggest: (scene: Scene, direction: string) => Promise<CopyOption[]>; onChange: (next: Scene) => void }) {
  const [direction, setDirection] = useState("");
  const [state, setState] = useState<{ kind: "idle" } | { kind: "loading" } | { kind: "failed"; message: string } | { kind: "ready"; options: CopyOption[]; original: Scene }>({ kind: "idle" });

  const ask = async () => {
    const original = state.kind === "ready" ? state.original : scene;
    setState({ kind: "loading" });
    try {
      setState({ kind: "ready", options: await onSuggest(scene, direction.trim()), original });
    } catch (err) {
      setState({ kind: "failed", message: `The AI could not suggest alternatives: ${err instanceof Error ? err.message : "unknown error"} You can still edit the text by hand.` });
    }
  };

  return (
    <div className="suggest">
      {state.kind !== "ready" && (
        <button type="button" className="secondary small" disabled={state.kind === "loading"} onClick={ask}>
          {state.kind === "loading" ? "Writing…" : "Rewrite with AI"}
        </button>
      )}
      {state.kind === "failed" && <p className="err">{state.message}</p>}
      {state.kind === "ready" && (
        <>
          <p className="hint">Pick one to use it. Only this scene changes.</p>
          <ul className="options">
            {state.options.map((o, i) => (
              <li key={i}>
                <button type="button" onClick={() => onChange(applyOption(scene, o))}>
                  <strong>{o.headline}</strong>
                  {o.subline && scene.type !== "step" && scene.type !== "reward" && <span>{o.subline}</span>}
                  {o.buttonLabel && scene.type === "cta" && <span className="pill">{o.buttonLabel}</span>}
                </button>
              </li>
            ))}
          </ul>
          <div className="suggestbar">
            <input
              value={direction}
              maxLength={120}
              placeholder="Not quite? Say how: shorter, funnier, mention the price"
              aria-label="Direction for more alternatives"
              onChange={(e) => setDirection(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void ask();
              }}
            />
            <button type="button" className="secondary small" onClick={ask}>
              Try again
            </button>
            <button type="button" className="link" onClick={() => (onChange(state.original), setState({ kind: "idle" }))}>
              Undo
            </button>
          </div>
        </>
      )}
    </div>
  );
}

const REWARD_STYLES = [
  { value: "confetti", label: "Confetti" },
  { value: "coins", label: "Coins" },
  { value: "badge", label: "Badge only" },
] as const;

/** Text field for one piece of copy. An empty optional field is stored as "not set". */
function Copy(props: { label: string; value: string; max: number; onChange: (v: string) => void; optional?: boolean }) {
  return (
    <label className="field">
      <span>
        {props.label}
        {props.optional && <em> (optional)</em>}
        <small>
          {props.value.length}/{props.max}
        </small>
      </span>
      <input value={props.value} maxLength={props.max} onChange={(e) => props.onChange(e.target.value)} />
    </label>
  );
}

/** Prompt box and status for the AI clip behind (or forming) one scene. */
function FootagePanel({ scene, fx, required }: { scene: Scene; fx: FootageControls; required: boolean }) {
  const clip = fx.clipFor(scene.footageId);
  const job = fx.jobFor(scene.footageId);
  const [draft, setDraft] = useState<string | null>(null);
  const [open, setOpen] = useState(required || !!clip);
  const text = draft ?? clip?.prompt ?? "";
  const shared = fx.usedBy(scene.footageId);
  const busy = job && job.state !== "failed";

  const commit = () => {
    if (draft === null) return;
    const next = draft.trim();
    setDraft(null);
    // A footage shot always needs a description, so emptying its box keeps the old one.
    if (!next && required) return;
    if (next !== (clip?.prompt ?? "")) fx.setPrompt(scene.id, next || null);
  };

  if (!open && !required)
    return (
      <div className="footage">
        <button type="button" className="link" disabled={!fx.available} onClick={() => setOpen(true)}>
          {scene.type === "reward" ? "Film the payoff" : "Put AI footage behind this scene"}
        </button>
        {!fx.available && <span className="hint"> AI footage is not set up on this server.</span>}
      </div>
    );

  return (
    <div className="footage">
      <label className="field">
        <span>
          {required ? "Filmed opening: what happens" : scene.type === "reward" ? "Filmed payoff: what happens" : "AI footage behind this scene"}
          <small>{text.length}/600</small>
        </span>
        <textarea
          value={text}
          maxLength={600}
          rows={2}
          placeholder="A student unpacks a parcel in a sunny bedroom, slow push-in, warm light."
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
        />
      </label>
      <p className="hint">Describe what the person does, where, and the light. The same person from the cast appears; this shot never shows a phone or app screen.</p>
      <div className="row">
        {clip?.src && !busy && <span className="okText">Clip ready.</span>}
        {job?.state === "submitting" && <span className="hint">Sending to the video model…</span>}
        {job?.state === "queued" && <span className="hint">Queued{job.position > 0 ? ` (position ${job.position})` : ""}…</span>}
        {job?.state === "running" && <span className="hint">Generating, usually 2 to 8 minutes…</span>}
        {job?.state === "failed" && <span className="err inline">{job.message}</span>}
        {clip && job?.state === "failed" && job.requestId && (
          <button type="button" className="secondary small" onClick={() => fx.checkAgain(clip.id)}>
            Check again (free)
          </button>
        )}
        {clip && !busy && (
          <button type="button" className="secondary small" disabled={!fx.available || !clip.prompt.trim() || draft !== null} onClick={() => fx.generate(clip.id)}>
            {clip.src ? "Generate a new clip" : job?.state === "failed" ? "Try again" : "Generate clip"} ({fx.costPerClip})
          </button>
        )}
        {!required && (
          <button
            type="button"
            className="secondary small"
            onClick={() => {
              setDraft(null);
              setOpen(false);
              if (clip) fx.setPrompt(scene.id, null);
            }}
          >
            Use a plain background
          </button>
        )}
        {!clip && !required && draft === null && <span className="hint">Type a description, then click outside the box.</span>}
      </div>
      {shared > 1 && scene.type !== "step" && <p className="hint">This clip is shared by {shared} scenes; editing it here changes it for this scene only.</p>}
      {!fx.available && !clip?.src && <p className="hint warnText">AI footage is not set up on this server, so this scene shows a plain background.</p>}
    </div>
  );
}

/**
 * The editor that opens under a timeline row. Everything here writes straight
 * to the template, so the preview updates as you type.
 */
export default function SceneEditor(props: {
  scene: Scene;
  assets: Asset[];
  /** Product update assets the ad has (for the hook and the reward). */
  media: Media[];
  onChange: (next: Scene) => void;
  /** Step-only actions. Undefined entries are not available right now. */
  onMove?: (by: -1 | 1) => void;
  canMoveUp?: boolean;
  canMoveDown?: boolean;
  onRemove?: () => void;
  onSuggest: (scene: Scene, direction: string) => Promise<CopyOption[]>;
  /** Only for the opening scene: switch between a text card and an AI footage shot. */
  onHookKind?: (kind: "hook" | "footage") => void;
  fx: FootageControls;
}) {
  const { scene, assets, media, onChange } = props;
  const ideas = <Suggestions scene={scene} onSuggest={props.onSuggest} onChange={onChange} />;
  // AI shots exist only in AI film: the opening, each step (filmed) and the payoff. The end card is always ours.
  const footage =
    !props.fx.film || scene.type === "cta" || scene.type === "step" ? null : (
      <FootagePanel key={`${scene.id}-${scene.footageId ?? "none"}`} scene={scene} fx={props.fx} required={scene.type === "footage"} />
    );
  const opening = props.onHookKind && props.fx.film ? (
    <div className="field">
      <span>Opening</span>
      <div className="modes" role="group" aria-label="Opening style">
        <button type="button" className={scene.type === "hook" ? "on" : ""} onClick={() => props.onHookKind?.("hook")}>
          Text card
        </button>
        <button type="button" className={scene.type === "footage" ? "on" : ""} disabled={!props.fx.available} onClick={() => props.onHookKind?.("footage")}>
          Filmed
        </button>
      </div>
    </div>
  ) : null;
  const arrange =
    props.onMove || props.onRemove ? (
      <div className="stepbtns">
        <button type="button" className="secondary small" disabled={!props.canMoveUp} onClick={() => props.onMove?.(-1)}>
          Move earlier
        </button>
        <button type="button" className="secondary small" disabled={!props.canMoveDown} onClick={() => props.onMove?.(1)}>
          Move later
        </button>
        <button type="button" className="secondary small danger" disabled={!props.onRemove} onClick={() => props.onRemove?.()}>
          Remove
        </button>
      </div>
    ) : null;
  const asset = "assetId" in scene && scene.assetId ? assets.find((a) => a.id === scene.assetId) : undefined;
  const mediaName = (m: Media, i: number) => `${m.kind === "video" ? "Clip" : "Image"} ${i + 1}: ${m.label.replace(/\.[^.]+$/, "").slice(0, 30)}`;

  /** Everything people rarely need: length, order, and (AI film) the opening style. */
  const more = (
    <details className="more">
      <summary>More options</summary>
      {opening}
      <div className="fieldrow">
        <label className="field narrow">
          <span>Length (seconds)</span>
          <input
            type="number"
            min={1}
            max={8}
            step={0.25}
            value={scene.durationSec}
            onChange={(e) => {
              const v = Math.min(8, Math.max(1, Number(e.target.value) || 1));
              onChange({ ...scene, durationSec: v });
            }}
          />
        </label>
        {arrange}
      </div>
    </details>
  );

  const optionalText = (label: string, value: string | undefined, max: number, set: (v: string | undefined) => void) => (
    <Copy label={label} optional value={value ?? ""} max={max} onChange={(v) => set(v || undefined)} />
  );
  const without = <S extends Scene, K extends keyof S>(s: S, key: K, v: S[K] | undefined): S => {
    const next = { ...s };
    if (v === undefined) delete next[key];
    else next[key] = v;
    return next;
  };

  if (scene.type === "hook") {
    return (
      <div className="sceneedit">
        <Copy label="Headline" value={scene.headline} max={60} onChange={(headline) => onChange({ ...scene, headline })} />
        {optionalText("Second line", scene.subline, 80, (v) => onChange(without(scene, "subline", v)))}
        {media.length > 0 && (
          <label className="field">
            <span>Product asset behind the headline</span>
            <select value={scene.mediaId ?? ""} onChange={(e) => onChange(without(scene, "mediaId", e.target.value || undefined))}>
              <option value="">None, plain colour</option>
              {media.map((m, i) => (
                <option key={m.id} value={m.id}>
                  {mediaName(m, i)}
                </option>
              ))}
            </select>
          </label>
        )}
        {ideas}
        {footage}
        {more}
      </div>
    );
  }

  if (scene.type === "footage") {
    return (
      <div className="sceneedit">
        {optionalText("Caption over the clip", scene.caption, 60, (v) => onChange(without(scene, "caption", v)))}
        {ideas}
        {footage}
        {more}
      </div>
    );
  }

  if (scene.type === "cta") {
    return (
      <div className="sceneedit">
        <Copy label="Headline" value={scene.headline} max={50} onChange={(headline) => onChange({ ...scene, headline })} />
        <Copy label="Button" value={scene.buttonLabel} max={24} onChange={(buttonLabel) => onChange({ ...scene, buttonLabel })} />
        {optionalText("Line under the button", scene.subline, 60, (v) => onChange(without(scene, "subline", v)))}
        {ideas}
        {more}
      </div>
    );
  }

  if (scene.type === "reward") {
    // What the payoff shows: a screenshot in the phone, a product asset, or just the celebration.
    const shows = scene.mediaId ? `m:${scene.mediaId}` : scene.assetId ? `a:${scene.assetId}` : "";
    return (
      <div className="sceneedit">
        <Copy label="Headline" value={scene.headline} max={40} onChange={(headline) => onChange({ ...scene, headline })} />
        <div className="fieldrow">
          <label className="field">
            <span>Celebration</span>
            <select value={scene.style} onChange={(e) => onChange({ ...scene, style: e.target.value as typeof scene.style })}>
              {REWARD_STYLES.map((s) => (
                <option key={s.value} value={s.value}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>
          {!scene.footageId && (
            <label className="field">
              <span>Shows</span>
              <select
                value={shows}
                onChange={(e) => {
                  const [kind, id] = [e.target.value.slice(0, 1), e.target.value.slice(2)];
                  const next = { ...scene };
                  delete next.assetId;
                  delete next.mediaId;
                  if (kind === "a") next.assetId = id;
                  if (kind === "m") next.mediaId = id;
                  onChange(next);
                }}
              >
                <option value="">Just the celebration</option>
                <optgroup label="Your screenshots">
                  {assets.map((a, i) => (
                    <option key={a.id} value={`a:${a.id}`}>
                      {a.label || `Screenshot ${i + 1}`}
                    </option>
                  ))}
                </optgroup>
                {media.length > 0 && (
                  <optgroup label="Product assets">
                    {media.map((m, i) => (
                      <option key={m.id} value={`m:${m.id}`}>
                        {mediaName(m, i)}
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>
            </label>
          )}
        </div>
        {scene.style !== "badge" && scene.assetId && scene.durationSec < 2.9 && <p className="hint warnText">Under 2.9 seconds the confetti is still falling when the scene ends.</p>}
        {ideas}
        {footage}
        {more}
      </div>
    );
  }

  // Step
  return (
    <div className="sceneedit">
      <Copy label="Caption" value={scene.caption} max={60} onChange={(caption) => onChange({ ...scene, caption })} />
      <label className="field">
        <span>Screenshot</span>
        <select
          value={scene.assetId}
          onChange={(e) => {
            // Tap and zoom points belong to the old screenshot, so they are cleared.
            const next: StepScene = { ...scene, assetId: e.target.value };
            delete next.tap;
            delete next.focus;
            onChange(next);
          }}
        >
          {assets.map((a, i) => (
            <option key={a.id} value={a.id}>
              {a.label || `Screenshot ${i + 1}`}
            </option>
          ))}
        </select>
      </label>
      {ideas}
      {asset ? <StepEditor scene={scene} asset={asset} onChange={onChange} filmed={!!props.fx.handsFor(scene.handsId)?.composite} /> : <p className="err">This step points at a screenshot that is no longer there. Pick one above.</p>}
      {props.fx.film && <HandsPanel scene={scene} fx={props.fx} />}
      {more}
    </div>
  );
}
