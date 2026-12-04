"use client";

import { useRef, useState, type Dispatch, type SetStateAction } from "react";
import { MAX_CLIP_SECONDS, MAX_MEDIA, MAX_UPLOADS, loadMedia, loadUpload } from "@/lib/images";
import type { ScreenTag } from "@/lib/plan";
import { PRESETS, type Structure } from "@/lib/structure";
import StructurePicker from "./StructurePicker";
import type { Media, TemplateId } from "@/lib/template";

export type Upload = {
  id: string;
  url: string;
  width: number;
  height: number;
  label: string;
  /** True while the label is still the file name, so tagging may replace it. */
  autoLabel: boolean;
  /** new: not sent yet. untagged: tagging failed, the ad still works with manual tap points. */
  status: "new" | "tagging" | "tagged" | "untagged";
  tag?: ScreenTag;
};

export type Busy = null | "tagging" | "planning";

const STATUS_TEXT = {
  new: "Ready",
  tagging: "Reading screen…",
  tagged: "",
  untagged: "Not tagged, set taps by hand",
} as const;

export default function NewAdPanel(props: {
  uploads: Upload[];
  setUploads: Dispatch<SetStateAction<Upload[]>>;
  brief: string;
  setBrief: (v: string) => void;
  appName: string;
  setAppName: (v: string) => void;
  busy: Busy;
  onGenerate: () => void;
  template: TemplateId | "auto";
  setTemplate: (t: TemplateId | "auto") => void;
  /** Whether the server can make AI footage at all. */
  footageAvailable: boolean;
  autoFootage: boolean;
  setAutoFootage: (v: boolean) => void;
  costPerClip: string;
  costPerHands: string;
  /** Rough cost of filming a whole AI film ad. */
  costPerFilm: string;
  /** Optional product update assets (images, short clips). */
  media: Media[];
  setMedia: Dispatch<SetStateAction<Media[]>>;
  /** The template structure: a preset, a saved one, or the user's own. */
  structure: Structure;
  setStructure: (s: Structure) => void;
}) {
  const { uploads, setUploads, brief, setBrief, appName, setAppName, busy, onGenerate, template, setTemplate, footageAvailable, autoFootage, setAutoFootage } = props;
  const { media, setMedia } = props;
  const film = template === "aifilm";
  const [problems, setProblems] = useState<string[]>([]);
  const [mediaProblems, setMediaProblems] = useState<string[]>([]);
  const [switched, setSwitched] = useState(false);
  const mediaInput = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const nextId = useRef(1);

  const addFiles = async (list: FileList | null) => {
    if (!list?.length) return;
    const room = MAX_UPLOADS - uploads.length;
    const files = Array.from(list);
    const found: string[] = [];
    if (files.length > room) found.push(`Only ${MAX_UPLOADS} screenshots fit in one ad, so ${files.length - room} were skipped.`);
    const added: Upload[] = [];
    for (const file of files.slice(0, Math.max(0, room))) {
      try {
        const img = await loadUpload(file);
        added.push({ id: `s${nextId.current++}`, ...img, label: file.name.replace(/\.[^.]+$/, "").slice(0, 40), autoLabel: true, status: "new" });
      } catch (err) {
        found.push(err instanceof Error ? err.message : `${file.name}: could not be added.`);
      }
    }
    setProblems(found);
    if (added.length) setUploads((u) => [...u, ...added].slice(0, MAX_UPLOADS));
    if (input.current) input.current.value = "";
  };

  const addMedia = async (list: FileList | null) => {
    if (!list?.length) return;
    const room = MAX_MEDIA - media.length;
    const files = Array.from(list);
    const found: string[] = [];
    if (files.length > room) found.push(`Up to ${MAX_MEDIA} product assets per ad, so ${files.length - room} were skipped.`);
    const added: Media[] = [];
    for (const file of files.slice(0, Math.max(0, room))) {
      try {
        const m = await loadMedia(file);
        added.push({ id: `m${nextId.current++}`, kind: m.kind, src: m.url, width: m.width, height: m.height, label: file.name.slice(0, 80), ...(m.durationSec ? { durationSec: m.durationSec } : {}) });
      } catch (err) {
        found.push(err instanceof Error ? err.message : `${file.name}: could not be added.`);
      }
    }
    setMediaProblems(found);
    if (added.length) setMedia((all) => [...all, ...added].slice(0, MAX_MEDIA));
    // Assets only show in a structure that has a place for them; switch to one that does.
    const s = props.structure;
    if (added.length && template !== "aifilm" && !s.auto && s.opening !== "asset" && s.reward !== "product") {
      const launch = PRESETS.find((p) => p.id === "launch");
      if (launch) {
        props.setStructure(launch);
        setSwitched(true);
      }
    }
    if (mediaInput.current) mediaInput.current.value = "";
  };

  const move = (i: number, by: number) =>
    setUploads((u) => {
      const j = i + by;
      if (j < 0 || j >= u.length) return u;
      const next = [...u];
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });

  return (
    <div className="newad">
      <div
        className={`drop${over ? " over" : ""}`}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          if (!busy) addFiles(e.dataTransfer.files);
        }}
      >
        <input ref={input} type="file" accept="image/png,image/jpeg,image/webp" multiple hidden onChange={(e) => addFiles(e.target.files)} />
        <button type="button" className="secondary" disabled={!!busy || uploads.length >= MAX_UPLOADS} onClick={() => input.current?.click()}>
          Add screenshots
        </button>
        <span className="hint">
          or drop them here. The app screens (or mockups) a user goes through, in order: these become the steps. Up to {MAX_UPLOADS}. {uploads.length}/{MAX_UPLOADS} added.
        </span>
      </div>
      {problems.map((p, i) => (
        <p key={i} className="err">
          {p}
        </p>
      ))}

      {uploads.length > 0 && (
        <ul className="shots">
          {uploads.map((u, i) => (
            <li key={u.id}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={u.url} alt="" />
              <div className="shotinfo">
                <input
                  value={u.label}
                  maxLength={40}
                  aria-label={`Name of screenshot ${i + 1}`}
                  disabled={!!busy}
                  onChange={(e) => setUploads((all) => all.map((x) => (x.id === u.id ? { ...x, label: e.target.value, autoLabel: false } : x)))}
                />
                <span className={`hint${u.status === "untagged" ? " warnText" : ""}`}>
                  {u.status === "tagged" ? `${u.tag?.elements.length ?? 0} elements found` : STATUS_TEXT[u.status]} · {u.width}×{u.height}
                </span>
              </div>
              <div className="shotbtns">
                <button type="button" aria-label="Move earlier" disabled={!!busy || i === 0} onClick={() => move(i, -1)}>
                  ↑
                </button>
                <button type="button" aria-label="Move later" disabled={!!busy || i === uploads.length - 1} onClick={() => move(i, 1)}>
                  ↓
                </button>
                <button type="button" aria-label="Remove" disabled={!!busy} onClick={() => setUploads((all) => all.filter((x) => x.id !== u.id))}>
                  ✕
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <label className="field">
        <span>Campaign brief</span>
        <textarea
          className="brief"
          value={brief}
          rows={3}
          maxLength={2000}
          disabled={!!busy}
          placeholder="Who is the ad for, what should it say, and what tone? Leave empty to let the AI work from the screens."
          onChange={(e) => setBrief(e.target.value)}
        />
      </label>
      <label className="field">
        <span>App name</span>
        <input value={appName} maxLength={30} placeholder="Optional" disabled={!!busy} onChange={(e) => setAppName(e.target.value)} />
      </label>

      <details className="extras" open={media.length > 0 || undefined}>
        <summary>Product update assets (optional)</summary>
        <p className="hint">
          Extras about the product or launch: a banner, a product photo, a short clip or a web page (an announcement or app-store page). They appear in the opening or the payoff, never as
          steps. Up to {MAX_MEDIA}, clips up to {MAX_CLIP_SECONDS} seconds.
        </p>
        <input ref={mediaInput} type="file" accept="image/png,image/jpeg,image/webp,video/mp4,video/webm,video/quicktime" multiple hidden onChange={(e) => addMedia(e.target.files)} />
        <button type="button" className="secondary small" disabled={!!busy || media.length >= MAX_MEDIA} onClick={() => mediaInput.current?.click()}>
          Add images or clips
        </button>
        {switched && <p className="hint okText">Structure switched to Product launch so your assets appear in the opening and payoff. You can pick another below.</p>}
        {mediaProblems.map((p, i) => (
          <p key={i} className="err">
            {p}
          </p>
        ))}
        {media.length > 0 && (
          <ul className="medialist">
            {media.map((m) => (
              <li key={m.id}>
                {m.kind === "video" ? (
                  <video src={m.src} muted loop autoPlay playsInline />
                ) : (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={m.src} alt="" />
                )}
                <span className="hint">
                  {m.kind === "video" ? `Clip, ${m.durationSec}s` : "Image"} · {m.width}×{m.height}
                </span>
                <button type="button" aria-label={`Remove ${m.label}`} disabled={!!busy} onClick={() => setMedia((all) => all.filter((x) => x.id !== m.id))}>
                  ✕
                </button>
              </li>
            ))}
          </ul>
        )}
      </details>

      <div className="field">
        <span>1. How is it made?</span>
        <div className="modecards" role="radiogroup" aria-label="Mode">
          <button type="button" role="radio" aria-checked={!film} className={!film ? "on" : ""} disabled={!!busy} onClick={() => setTemplate("walkthrough")}>
            <strong>Studio</strong>
          </button>
          <button type="button" role="radio" aria-checked={film} className={film ? "on" : ""} disabled={!!busy || !footageAvailable} onClick={() => setTemplate("aifilm")}>
            <strong>AI film</strong>
          </button>
        </div>
        {!footageAvailable && <p className="hint">AI film needs AI video, which is not set up on this server.</p>}
      </div>

      <div className="field">
        <span>2. Template structure</span>
        <StructurePicker value={props.structure} onChange={props.setStructure} film={film} hasMedia={media.length > 0} disabled={!!busy} />
      </div>
      {film && (
        <label className="check">
          <input type="checkbox" checked={autoFootage} disabled={!!busy} onChange={(e) => setAutoFootage(e.target.checked)} />
          Start filming straight away (untick to read the shot descriptions first).
        </label>
      )}

      <button type="button" className="primary" disabled={!!busy || uploads.length === 0} onClick={onGenerate}>
        {busy === "tagging" ? "Reading screenshots…" : busy === "planning" ? "Planning the ad…" : "Generate ad"}
      </button>
      {uploads.length === 0 && <span className="hint inline">Add at least one screenshot to generate.</span>}
    </div>
  );
}
