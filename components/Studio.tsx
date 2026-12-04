"use client";

import { Player, type PlayerRef } from "@remotion/player";
import { useEffect, useMemo, useRef, useState } from "react";
import { AdVideo, type EditableField } from "@/remotion/AdVideo";
import { dominantColor, luminance, mediaThumb, toModelImage } from "@/lib/images";
import { DEFAULT_BRAND, TEMPLATES, assembleProject, currentPlan, defaultPlan, keepStepEdits, pruneFootage, rebalanceSteps, structureOf, tapZone, type AdPlan, type ScreenTag } from "@/lib/plan";
import { AUTO_STRUCTURE, PRESETS, forMode, guessStory, type Structure } from "@/lib/structure";
import { FONTS, FONT_IDS, OUTLINES, TEXT_SIZES, fontStack, type FontId } from "@/lib/fonts";
import FilmProgress, { type FilmShot } from "./FilmProgress";
import { forgetClip, isClipActive, isLocalBusy, latestProject, rememberProject, runClip, withLocalBusy, type ClipJob } from "@/lib/clips";
import { compositeClip, trackClip, type Track } from "@/lib/screen-track";
import { runQa } from "@/lib/qa";
import { sampleProject } from "@/lib/sample";
import { PAID_STRESS, canStress, tamper, type StressKind, type Tampered } from "@/lib/tamper";
import { ProjectSchema, checkStructure, sceneCopy, totalFrames, totalSeconds, type Asset, type Brand, type Media, type Project, type Scene, type StepScene, type TemplateId } from "@/lib/template";
import ExportButton from "./ExportButton";
import NewAdPanel, { type Busy, type Upload } from "./NewAdPanel";
import QaPanel, { Compare, allFindings, groupProblems, type LensView, type QaState } from "./QaPanel";
import SceneEditor, { type CopyOption, type FootageControls } from "./SceneEditor";

const LABEL: Record<string, string> = { hook: "Hook", footage: "Footage", step: "Step", reward: "Reward", cta: "CTA" };

/** Product assets as the planner sees them: what each one is, plus a small picture (skipped if it cannot be read). */
async function mediaForPlan(list: Media[]) {
  return Promise.all(
    list.map(async (m) => ({
      id: m.id,
      kind: m.kind,
      label: m.label.slice(0, 120),
      width: m.width,
      height: m.height,
      ...(m.durationSec ? { durationSec: m.durationSec } : {}),
      ...(await mediaThumb(m).then((t) => ({ thumb: t.data })).catch(() => ({}))),
    })),
  );
}

/** POST JSON to one of our AI routes. Throws with a user-facing reason on any failure. */
async function postAi<T>(path: string, body: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  } catch {
    throw new Error("The server could not be reached.");
  }
  const json = await res.json().catch(() => null);
  if (!res.ok || !json) throw new Error(json?.message ?? "The AI request failed.");
  return json as T;
}

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const distance = (a: string, b: string) => Math.hypot(...rgb(a).map((v, i) => v - rgb(b)[i]));

/**
 * Brand colour from real pixels. The vision model only guesses the accent
 * colour, so we sample the actual buttons and keep the one nearest that guess.
 * Without a guess, the first main button that is not near-white wins.
 */
async function pickBrand(uploads: Upload[], appName: string): Promise<Brand> {
  const guess = uploads.find((u) => u.tag?.accentColor)?.tag?.accentColor;
  const sampled: { color: string; main: boolean }[] = [];
  for (const u of uploads) {
    for (const el of u.tag?.elements ?? []) {
      // With a guess to anchor on, any element may carry the brand colour (an icon, a badge).
      // Without one, only trust buttons, so a product photo cannot become the brand.
      if (!guess && el.kind !== "button") continue;
      const color = await dominantColor(u.url, el.box);
      if (color && luminance(color) < 0.7) sampled.push({ color, main: el.id === u.tag?.primaryElementId });
    }
  }
  let primary: string | undefined;
  if (guess) {
    const near = sampled.map((s) => ({ ...s, d: distance(s.color, guess) })).sort((x, y) => x.d - y.d)[0];
    primary = near && near.d < 70 ? near.color : guess;
  } else {
    primary = (sampled.find((s) => s.main) ?? sampled[0])?.color;
  }
  primary ??= DEFAULT_BRAND.primary;
  return {
    ...DEFAULT_BRAND,
    name: appName.trim() || DEFAULT_BRAND.name,
    primary,
    onPrimary: luminance(primary) > 0.45 ? "#14201F" : "#FFFFFF",
  };
}

/** The project as shown and exported: identical, unless the stress test swapped in a damaged screenshot. */
const withTamper = (p: Project, t: Tampered | null, stressHands: Record<string, string> = {}): Project =>
  t
    ? {
        ...p,
        assets: p.assets.map((a) => (a.id === t.assetId ? { ...a, src: t.url } : a)),
        // A hands-on shot of the damaged screen shows a composite made from the damaged copy.
        hands: p.hands.map((h) => (stressHands[h.id] ? { ...h, composite: stressHands[h.id] } : h)),
      }
    : p;

type Version = { id: number; label: string; at: number; project: Project };

type Tab = "create" | "edit" | "check" | "export";

type InlineEdit = { sceneId: string; field: EditableField; top: number; left: number; width: number; original: string };

/** Seconds of footage a clip must cover: the longest scene that uses it. */
const clipSeconds = (p: Project, footageId: string) => Math.max(1, ...p.scenes.filter((s) => s.footageId === footageId).map((s) => s.durationSec));

const money = (v: number) => `$${v.toFixed(2)}`;


const cleanCopyShort = (t: string) => t.trim().slice(0, 60);

/** AI film: who is in the film, their reference photo, and a way to change them. */
function CastPanel(props: { cast: { prompt: string; still?: string }; job?: ClipJob; available: boolean; costPerFilm: string; onRecast: (description: string) => void; onMake: () => void }) {
  const { cast, job } = props;
  const [draft, setDraft] = useState<string | null>(null);
  const text = draft ?? cast.prompt;
  return (
    <div className="castpanel">
      {cast.still ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={cast.still} alt="The cast: the person who appears in every shot" />
      ) : (
        <div className="castph">{job?.state === "submitting" ? "Making the cast photo…" : "No photo yet"}</div>
      )}
      <div className="castbody">
        <p className="hint">One made-up person appears in every filmed shot; this photo keeps them looking the same. Describe someone else to recast.</p>
        <textarea value={text} maxLength={500} rows={3} onChange={(e) => setDraft(e.target.value)} aria-label="Who is in the film" />
        {job?.state === "failed" && <p className="err">{job.message}</p>}
        <div className="row">
          {draft !== null && draft.trim() && draft.trim() !== cast.prompt && (
            <button type="button" className="secondary small" disabled={!props.available} onClick={() => (props.onRecast(draft), setDraft(null))}>
              Change who is in the film (re-films every shot, about {props.costPerFilm})
            </button>
          )}
          {!cast.still && draft === null && job?.state !== "submitting" && (
            <button type="button" className="secondary small" disabled={!props.available} onClick={props.onMake}>
              Make the cast photo and film the ad
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/** A starting person and setting for a hands-on step, from the brief. */
const handsPromptFrom = (brief: string) => {
  const first = brief.split(/(?<=[.!?])\s/)[0]?.trim() ?? "";
  return `A young adult in a bright, cosy everyday setting${first ? ` that fits this campaign: ${first.slice(0, 160)}` : ""}. Soft natural daylight.`;
};

/** A footage description from the brief, for a new footage shot. */
const cleanPrompt = (brief: string) => {
  const first = brief.split(/(?<=[.!?])\s/)[0]?.trim() ?? "";
  return first ? `${first.slice(0, 200)} Natural light, slow camera move.` : "";
};

const STRESS_KINDS: StressKind[] = ["stretch", "recolor", "price", "airedraw"];

export default function Studio() {
  const [json, setJson] = useState(() => JSON.stringify(sampleProject, null, 2));
  const [project, setProject] = useState<Project>(sampleProject);
  const [error, setError] = useState<string | null>(null);

  const [uploads, setUploads] = useState<Upload[]>([]);
  const [brief, setBrief] = useState("");
  const [appName, setAppName] = useState("");
  const [busy, setBusy] = useState<Busy>(null);
  const [notice, setNotice] = useState<{ tone: "good" | "warn"; text: string } | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [change, setChange] = useState("");
  const [tab, setTab] = useState<Tab>("create");
  const [inline, setInline] = useState<InlineEdit | null>(null);
  const [versions, setVersions] = useState<Version[]>([]);
  const versionId = useRef(1);
  const adCount = useRef(1);
  const player = useRef<PlayerRef>(null);

  // Studio is the default; AI film is picked on purpose (it costs money and takes minutes).
  const [template, setTemplate] = useState<TemplateId | "auto">("walkthrough");
  const [media, setMedia] = useState<Media[]>([]);
  const [structure, setStructure] = useState<Structure>(AUTO_STRUCTURE);
  // The QA lens: what the user enlarged (or closed) for one QA report; otherwise the first problem.
  const [lensPick, setLensPick] = useState<{ key: string; view: LensView | "closed" } | null>(null);
  const [footageInfo, setFootageInfo] = useState({ available: false, costPerClip: 0.62, costPerHands: 0.39 });
  const [stressHands, setStressHands] = useState<Record<string, string>>({});
  const [autoFootage, setAutoFootage] = useState(true);
  const [jobs, setJobs] = useState<Record<string, ClipJob>>({});
  // The edit box on the preview closes when you press outside it (not on blur: the player takes focus on click).
  useEffect(() => {
    if (!inline) return;
    const away = (e: PointerEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && !t.closest(".inline-edit") && !t.closest(".stagewrap [data-field]")) setInline(null);
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [inline]);

  useEffect(() => {
    rememberProject(project);
  }, [project]);
  useEffect(() => {
    fetch("/api/footage")
      .then((r) => r.json())
      .then((d) => {
        setFootageInfo({ available: !!d.available, costPerClip: Number(d.costPerClip) || 0.62, costPerHands: Number(d.costPerHands) || 0.39 });
        if (!d.available) setTemplate((t) => (t === "aifilm" ? "walkthrough" : t));
      })
      .catch(() => {});
  }, []);

  const [qa, setQa] = useState<QaState>({ status: "idle" });
  const [stress, setStress] = useState<StressKind | null>(null);
  const [tampered, setTampered] = useState<Tampered | null>(null);
  const shown = useMemo(() => withTamper(project, tampered, stressHands), [project, tampered, stressHands]);
  const shownKey = useMemo(() => JSON.stringify(shown), [shown]);

  const runQaFor = async (base: Project, t: Tampered | null, sh: Record<string, string> = stressHands) => {
    const view = withTamper(base, t, sh);
    setQa({ status: "running", progress: "Starting" });
    try {
      // QA compares against the original uploads, whatever the video is showing.
      const reference = Object.fromEntries(base.assets.map((a) => [a.id, a.src]));
      const report = await runQa(view, reference, (progress) => setQa({ status: "running", progress }));
      setQa({ status: "done", report, key: JSON.stringify(view) });
    } catch (err) {
      console.error(err);
      setQa({ status: "failed", message: `QA could not run: ${err instanceof Error ? err.message : "unknown error"}. The ad itself is not affected.` });
    }
  };

  // Free a stress-test copy a little later, once the player has let go of it.
  const revokeLater = (url: string) => setTimeout(() => URL.revokeObjectURL(url), 5000);

  const clearStress = () => {
    if (tampered) revokeLater(tampered.url);
    for (const url of Object.values(stressHands)) revokeLater(url);
    setStressHands({});
    setTampered(null);
    setStress(null);
  };

  const changeStress = async (kind: StressKind | null) => {
    if (tampered) revokeLater(tampered.url);
    for (const url of Object.values(stressHands)) revokeLater(url);
    if (kind === "airedraw") setQa({ status: "running", progress: "An AI image model is redrawing the screen" });
    let next: Tampered | null = null;
    try {
      next = kind ? await tamper(project, kind) : null;
    } catch (err) {
      setQa({ status: "failed", message: err instanceof Error ? err.message : "The stress test could not run." });
      setStressHands({});
      setTampered(null);
      setStress(null);
      return;
    }
    // If the damaged screenshot is filmed in a hands-on step, film it damaged too, so QA has to catch it there.
    const sh: Record<string, string> = {};
    if (next) {
      for (const s of project.scenes) {
        if (s.type !== "step" || !s.handsId || s.assetId !== next.assetId) continue;
        const h = project.hands.find((x) => x.id === s.handsId);
        if (!h?.src || !h.track) continue;
        setQa({ status: "running", progress: "Filming the damaged screen" });
        try {
          sh[h.id] = await compositeClip(h.src, h.track as Track, next.url, project.format.width, project.format.height);
        } catch {
          // Without it, the hands-on step simply shows the undamaged screen.
        }
      }
    }
    setStressHands(sh);
    setTampered(next);
    setStress(next ? kind : null);
    await runQaFor(project, next, sh);
  };

  const issues = useMemo(() => checkStructure(project), [project]);
  const errorCount = issues.filter((i) => i.level === "error").length;
  const exportBlocked = !!busy || !!tampered || errorCount > 0;

  const show = (p: Project) => {
    // Recorded straight away: two shots finishing in the same moment must both build on the newest ad.
    rememberProject(p);
    setProject(p);
    setJson(JSON.stringify(p, null, 2));
    setError(null);
  };

  const applyJson = (text: string) => {
    setJson(text);
    try {
      const parsed = ProjectSchema.safeParse(JSON.parse(text));
      if (parsed.success) {
        setProject(parsed.data);
        setError(null);
      } else {
        const i = parsed.error.issues[0];
        setError(`${i.path.join(".")}: ${i.message}`);
      }
    } catch {
      setError("Not valid JSON yet.");
    }
  };

  const generate = async () => {
    if (busy || uploads.length === 0) return;
    setNotice(null);
    setBusy("tagging");
    const patch = (id: string, change: Partial<Upload>) => setUploads((all) => all.map((u) => (u.id === id ? { ...u, ...change } : u)));

    // 1. Tag every screenshot that is not tagged yet, in parallel. A failure leaves it untagged.
    let tagProblem: string | null = null;
    const tagged = await Promise.all(
      uploads.map(async (u): Promise<Upload> => {
        if (u.tag) return u;
        patch(u.id, { status: "tagging" });
        try {
          const { tag } = await postAi<{ tag: ScreenTag }>("/api/tag", await toModelImage(u.url));
          // Keep a name the user typed; replace the file name with what the screen actually is.
          const label = u.autoLabel ? tag.label : u.label;
          patch(u.id, { tag, status: "tagged", label, autoLabel: false });
          return { ...u, tag, status: "tagged", label, autoLabel: false };
        } catch (err) {
          tagProblem = err instanceof Error ? err.message : "Tagging failed.";
          patch(u.id, { status: "untagged" });
          return { ...u, status: "untagged" };
        }
      }),
    );

    // 2. Plan the ad. Anything that goes wrong falls back to the default template.
    setBusy("planning");
    const assets: Asset[] = tagged.map((u) => ({ id: u.id, src: u.url, width: u.width, height: u.height, label: u.label, elements: u.tag?.elements ?? [] }));
    const tags = Object.fromEntries(tagged.map((u) => [u.id, u.tag]));
    const wanted = !footageInfo.available && template === "aifilm" ? "walkthrough" : template;
    const fallback = defaultPlan(assets, brief, appName, tags, wanted === "auto" ? "walkthrough" : wanted, media);
    const filmWanted = wanted === "aifilm";
    // "AI picks": the planner chooses the template; otherwise the user's template is followed.
    const autoPick = !!structure.auto;
    const userStructure = autoPick ? undefined : forMode(structure, filmWanted);
    const guess = () =>
      guessStory({ hasMedia: media.length > 0, brief, screenText: tagged.map((u) => [u.label, ...(u.tag?.elements ?? []).map((e) => `${e.label} ${e.text ?? ""}`)].join(" ")).join(" ") });
    const brand = await pickBrand(tagged, appName);
    const id = `ad-${adCount.current++}`;

    let plan: AdPlan = fallback;
    let planProblem: string | null = null;
    if (tagged.some((u) => u.tag)) {
      try {
        const screens = tagged.map((u) => ({
          id: u.id,
          label: u.tag?.label ?? u.label,
          summary: u.tag?.summary ?? "",
          elements: (u.tag?.elements ?? []).map((e) => ({ id: e.id, kind: e.kind, label: e.label, ...(e.text ? { text: e.text } : {}) })),
        }));
        plan = (await postAi<{ plan: AdPlan }>("/api/plan", { brief, appName, screens, template: wanted, ...(userStructure ? { structure: userStructure } : { pickStory: true }), media: await mediaForPlan(media) })).plan;
      } catch (err) {
        planProblem = err instanceof Error ? err.message : "Planning failed.";
      }
    } else {
      planProblem = tagProblem ?? "The screenshots could not be read.";
    }

    // The template to build: the user's, or the one the AI picked (or the rule's guess if planning failed).
    const pickedPreset = autoPick ? (planProblem ? guess() : (PRESETS.find((p) => p.angle === plan.story) ?? guess())) : undefined;
    const why = planProblem ? "Picked from your screens and brief, as AI planning was not available." : plan.storyWhy;
    // Product assets the user added always appear: a story with no place for them opens on one.
    const withAssets = pickedPreset && media.length > 0 && pickedPreset.opening !== "asset" && pickedPreset.reward !== "product" ? { ...pickedPreset, opening: "asset" as const } : pickedPreset;
    const chosenStructure = withAssets ? forMode({ ...withAssets, ...(why ? { why } : {}) }, filmWanted) : userStructure!;
    let built: Project;
    try {
      built = assembleProject({ id, plan, assets, brand, footage: project.footage, hands: project.hands, cast: project.cast, media, structure: chosenStructure });
      if (checkStructure(built).some((i) => i.level === "error")) throw new Error("structure");
    } catch {
      planProblem ??= "The AI plan did not fit the ad template.";
      built = assembleProject({ id, plan: fallback, assets, brand, footage: project.footage, hands: project.hands, cast: project.cast, media, structure: chosenStructure });
    }

    snapshot("Before generating a new ad");
    show(built);
    setSelected(null);
    setTab("edit");
    clearStress();
    setBusy(null);
    player.current?.seekTo(0);
    if (planProblem)
      setNotice({
        tone: "warn",
        text: `AI planning was not used: ${planProblem} Built with the default template instead. Check the copy, and click a step to drag its tap point onto the right button.`,
      });
    else if (tagProblem)
      setNotice({ tone: "warn", text: `Planned by AI, but some screenshots could not be tagged: ${tagProblem} Click those steps to set the tap point by hand.` });
    // Check the new ad straight away, and start the footage if the user asked for it.
    void runQaFor(built, null);
    if (autoFootage) generateMissing(built);
  };

  /* ---------------- AI footage ---------------- */

  /** Queue one clip with the video model and poll until it is ready. Never resubmits on its own. */
  const generateClip = (footageId: string, from: Project = latestProject() ?? project, resume?: string) => {
    const clip = from.footage.find((f) => f.id === footageId);
    if (!clip || !footageInfo.available) return;
    // AI film shots are made from the cast photo, so they wait for it.
    if (clip.fromCast && !from.cast?.still) return;
    const prompt = clip.prompt;
    // AI film: the filmed item matches the user's product photo, if the shot has one.
    const product = clip.productId ? from.media.find((m) => m.id === clip.productId && m.kind === "image")?.src : undefined;
    void runClip(footageId, prompt, clipSeconds(from, footageId), {
      job: (job) =>
        setJobs((all) => {
          const next = { ...all };
          if (job) next[footageId] = job;
          else delete next[footageId];
          return next;
        }),
      done: (url) => {
        // Only attach the clip if the scene still wants this exact description.
        const cur = latestProject() ?? from;
        if (cur.footage.some((f) => f.id === footageId && f.prompt === prompt))
          show({ ...cur, footage: cur.footage.map((f) => (f.id === footageId ? { ...f, src: url } : f)) });
      },
    }, resume, clip.fromCast && from.cast?.still ? { cast: from.cast.still, ...(product ? { productImage: product } : {}) } : {});
  };

  const setJobFor = (id: string, job: ClipJob | null) =>
    setJobs((all) => {
      const next = { ...all };
      if (job) next[id] = job;
      else delete next[id];
      return next;
    });

  /**
   * Hands-on shot, start to finish: the server makes the opening photo and
   * queues its animation; when the green-screen clip is back, the browser
   * follows the screen through every frame, then places the step's untouched
   * screenshot onto it. Never resubmits on its own.
   */
  const generateHands = (handsId: string, from: Project = latestProject() ?? project, resume?: string) => {
    const h = from.hands.find((x) => x.id === handsId);
    const step = from.scenes.find((s) => s.type === "step" && s.handsId === handsId);
    if (!h || !step || step.type !== "step" || !footageInfo.available) return;
    // In AI film every shot shows the same person, so it waits for the cast photo.
    if (from.template === "aifilm" && !from.cast?.still) return;
    const prompt = h.prompt;
    void runClip(
      handsId,
      prompt,
      4,
      {
        job: (job) => setJobFor(handsId, job),
        done: async (url) => {
          // Mark it busy straight away, so there is no moment where the shot looks unmade (and payable again).
          setJobFor(handsId, { state: "tracking", progress: 0 });
          try {
            const track = await withLocalBusy(handsId, () => trackClip(url, 24, (p) => setJobFor(handsId, { state: "tracking", progress: p })));
            const cur = latestProject() ?? from;
            if (!cur.hands.some((x) => x.id === handsId && x.prompt === prompt)) return setJobFor(handsId, null);
            const next = { ...cur, hands: cur.hands.map((x) => (x.id === handsId ? { ...x, src: url, track, composite: undefined, compositeFor: undefined } : x)) };
            show(next);
            await buildComposite(handsId, next);
          } catch (err) {
            setJobFor(handsId, { state: "failed", message: err instanceof Error ? err.message : "The phone screen could not be followed." });
          }
        },
      },
      resume,
      { tap: tapZone(step.tap), ...(from.template === "aifilm" && from.cast?.still ? { cast: from.cast.still } : {}) },
    );
  };

  /** AI film: make the cast photo, then start every shot from it. */
  const makeCast = async (from: Project) => {
    if (!from.cast || from.cast.still || !footageInfo.available || isClipActive("cast")) return;
    const description = from.cast.prompt;
    setJobFor("cast", { state: "submitting" });
    try {
      await withLocalBusy("cast", async () => {
        const { still } = await postAi<{ still: string }>("/api/cast", { description });
        const cur = latestProject() ?? from;
        setJobFor("cast", null);
        if (cur.cast?.prompt !== description) return;
        const next = { ...cur, cast: { prompt: description, still } };
        show(next);
        generateMissing(next);
      });
    } catch (err) {
      setJobFor("cast", { state: "failed", message: err instanceof Error ? err.message : "The cast photo could not be made." });
    }
  };

  /** Place the step's screenshot into a tracked hands-on clip (about 10 to 20 seconds in the browser). */
  const buildComposite = async (handsId: string, from: Project) => {
    const h = from.hands.find((x) => x.id === handsId);
    const step = from.scenes.find((s) => s.type === "step" && s.handsId === handsId);
    const asset = step?.type === "step" ? from.assets.find((a) => a.id === step.assetId) : undefined;
    if (!h?.src || !h.track || !asset || isLocalBusy(`${handsId}:composite`)) return;
    const src = h.src;
    const shotSrc = asset.src;
    try {
      const url = await withLocalBusy(`${handsId}:composite`, () =>
        compositeClip(src, h.track as Track, shotSrc, from.format.width, from.format.height, (p) => setJobFor(handsId, { state: "compositing", progress: p })),
      );
      const cur = latestProject() ?? from;
      const still = cur.hands.find((x) => x.id === handsId);
      const curStep = cur.scenes.find((s) => s.type === "step" && s.handsId === handsId);
      const curAsset = curStep?.type === "step" ? cur.assets.find((a) => a.id === curStep.assetId) : undefined;
      setJobFor(handsId, null);
      if (!still || still.src !== src || curAsset?.src !== shotSrc) return URL.revokeObjectURL(url);
      show({ ...cur, hands: cur.hands.map((x) => (x.id === handsId ? { ...x, composite: url, compositeFor: shotSrc } : x)) });
    } catch (err) {
      setJobFor(handsId, { state: "failed", message: err instanceof Error ? err.message : "The screenshot could not be placed into the clip." });
    }
  };

  // A hands-on step whose screenshot changed (or whose composite is missing) gets a fresh composite.
  useEffect(() => {
    for (const s of project.scenes) {
      if (s.type !== "step" || !s.handsId) continue;
      const h = project.hands.find((x) => x.id === s.handsId);
      const asset = project.assets.find((a) => a.id === s.assetId);
      if (!h?.src || !h.track || !asset || isLocalBusy(h.id) || isLocalBusy(`${h.id}:composite`)) continue;
      if (h.composite && h.compositeFor === asset.src) continue;
      void buildComposite(h.id, project);
    }
    // buildComposite only reads what it is given, so the project is the only input that matters here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project]);

  /** Keep waiting for a clip that timed out or lost contact, without paying for a new one. */
  const checkAgain = (id: string) => {
    const job = jobs[id];
    if (job?.state !== "failed" || !job.requestId) return;
    if (project.hands.some((h) => h.id === id)) generateHands(id, latestProject() ?? project, job.requestId);
    else generateClip(id, latestProject() ?? project, job.requestId);
  };

  /** Start every clip and hands-on shot that has no video yet and is not already on its way. */
  const generateMissing = (from: Project = project) => {
    // AI film: the cast photo comes first; every shot is made from it.
    if (from.template === "aifilm" && from.cast && !from.cast.still) return void makeCast(from);
    for (const f of from.footage) if (!f.src && !isClipActive(f.id)) generateClip(f.id, from);
    for (const h of from.hands) if (!h.src && !isClipActive(h.id)) generateHands(h.id, from);
  };

  /**
   * AI film: change who is in the film. A new cast means a new cast photo and,
   * once it is made, every shot filmed again (they all show the old person).
   */
  const recast = (description: string) => {
    const prompt = description.trim().slice(0, 500);
    if (!prompt || project.template !== "aifilm") return;
    for (const f of project.footage) forgetClip(f.id);
    for (const h of project.hands) forgetClip(h.id);
    setJobs({});
    const next: Project = {
      ...project,
      cast: { prompt },
      footage: project.footage.map((f) => ({ id: f.id, prompt: f.prompt, fromCast: true })),
      hands: project.hands.map((h) => ({ id: h.id, prompt: h.prompt })),
    };
    show(next);
  };

  /** Make a step a hands-on shot with this description of the person and setting, or back to the phone mockup (null). */
  const setStepHands = (sceneId: string, prompt: string | null) => {
    const scene = project.scenes.find((s) => s.id === sceneId);
    if (!scene || scene.type !== "step") return;
    let hands = project.hands;
    let handsId: string | undefined;
    if (prompt) {
      const same = hands.find((h) => h.prompt === prompt);
      if (same) handsId = same.id;
      else if (scene.handsId) {
        // A new description needs a new shot: the old clip no longer matches it.
        const id = scene.handsId;
        handsId = id;
        forgetClip(id);
        setJobFor(id, null);
        hands = hands.map((h) => (h.id === id ? { id, prompt } : h));
      } else {
        let n = hands.length + 1;
        while (hands.some((h) => h.id === `h${n}`)) n++;
        handsId = `h${n}`;
        hands = [...hands, { id: handsId, prompt }];
      }
    }
    const scenes = project.scenes.map((s) => {
      if (s.id !== sceneId || s.type !== "step") return s;
      const next = { ...s };
      if (handsId) {
        next.handsId = handsId;
        // Filmed shots have no camera move of their own.
        delete next.focus;
      } else delete next.handsId;
      return next;
    });
    show(pruneFootage({ ...project, hands, scenes }));
  };

  /** Set, change or clear (null) the footage description for one scene. */
  const setScenePrompt = (sceneId: string, prompt: string | null) => {
    const scene = project.scenes.find((s) => s.id === sceneId);
    if (!scene) return;
    let footage = project.footage;
    let footageId: string | undefined;
    if (prompt) {
      const same = footage.find((f) => f.prompt === prompt);
      // Steps share their clip by design; a clip shared any other way is copied before it changes.
      const shared = scene.footageId ? project.scenes.some((s) => s.footageId === scene.footageId && s.id !== sceneId && !(scene.type === "step" && s.type === "step")) : false;
      if (same) footageId = same.id;
      else if (scene.footageId && !shared) {
        // A new description needs a new clip: the old video no longer matches it.
        const id = scene.footageId;
        footageId = id;
        forgetClip(id);
        setJobs((all) => {
          const next = { ...all };
          delete next[id];
          return next;
        });
        footage = footage.map((f) => (f.id === id ? { id: f.id, prompt } : f));
      } else {
        let n = footage.length + 1;
        while (footage.some((f) => f.id === `f${n}`)) n++;
        footageId = `f${n}`;
        footage = [...footage, { id: footageId, prompt }];
      }
    }
    // The app steps share one background, so a step's footage applies to every step.
    const target = (s: Scene) => s.id === sceneId || (scene.type === "step" && s.type === "step");
    const scenes = project.scenes.map((s) => {
      if (!target(s)) return s;
      if (footageId) return { ...s, footageId } as Scene;
      if (s.type === "footage") return s;
      const next = { ...s };
      delete next.footageId;
      return next;
    });
    show(pruneFootage({ ...project, footage, scenes }));
  };

  const missingClips = project.footage.filter((f) => !f.src && !jobs[f.id]);
  const missingHands = project.hands.filter((h) => !h.src && !jobs[h.id]);
  // In AI film every clip starts from a photo of the cast, so it costs what a phone-in-hand shot does.
  const missingCost = missingClips.length * (project.template === "aifilm" ? footageInfo.costPerHands : footageInfo.costPerClip) + missingHands.length * footageInfo.costPerHands;
  const film = project.template === "aifilm";
  // While filming, "not ready yet" is progress, not a problem: the film panel shows it.
  const shownIssues = film ? issues.filter((i) => !/not ready yet/.test(i.message)) : issues;
  const fromJob = (id: string, label: string, sceneId: string, job: ClipJob, retry: () => void): FilmShot => {
    if (job.state === "failed") return { id, label, sceneId, state: "failed", detail: job.message, retry, ...(job.requestId ? { checkAgain: () => checkAgain(id) } : {}) };
    if (job.state === "tracking") return { id, label, sceneId, state: "working", detail: "Finding the phone screen", progress: job.progress };
    if (job.state === "compositing") return { id, label, sceneId, state: "working", detail: "Placing your screenshot", progress: job.progress };
    return { id, label, sceneId, state: "working", detail: job.state === "submitting" ? "Making the photo" : job.state === "queued" ? "Queued to film" : "Filming" };
  };
  let stepNo = 0;
  const filmShots: FilmShot[] = !film
    ? []
    : [
        ...(project.cast
          ? [
              project.cast.still
                ? { id: "cast", label: "Cast photo", state: "done" as const, detail: "Same person in every shot", thumb: project.cast.still }
                : jobs.cast?.state === "failed"
                  ? { id: "cast", label: "Cast photo", state: "failed" as const, detail: jobs.cast.message, retry: () => makeCast(project), retryCost: "$0.04" }
                  : jobs.cast
                    ? { id: "cast", label: "Cast photo", state: "working" as const, detail: "Making the cast photo" }
                    : { id: "cast", label: "Cast photo", state: "idle" as const, detail: "Not made yet" },
            ]
          : []),
        ...project.scenes.flatMap((sc): FilmShot[] => {
          if (sc.type === "step") stepNo++;
          if (sc.type === "step" && sc.handsId) {
            const h = project.hands.find((x) => x.id === sc.handsId);
            if (!h) return [];
            const label = `Step ${stepNo}`;
            if (h.composite) return [{ id: h.id, label, sceneId: sc.id, state: "done", detail: "Filmed, screenshot placed" }];
            if (jobs[h.id]) return [fromJob(h.id, label, sc.id, jobs[h.id], () => generateHands(h.id))];
            if (h.src) return [{ id: h.id, label, sceneId: sc.id, state: "working", detail: "Placing your screenshot" }];
            if (!project.cast?.still) return [{ id: h.id, label, sceneId: sc.id, state: "waiting", detail: "Waits for the cast photo" }];
            return [{ id: h.id, label, sceneId: sc.id, state: "idle", detail: "Not filmed yet" }];
          }
          if (sc.type !== "step" && sc.footageId) {
            const f = project.footage.find((x) => x.id === sc.footageId);
            if (!f) return [];
            const label = sc.type === "reward" ? "Payoff" : "Opening";
            if (f.src) return [{ id: f.id, label, sceneId: sc.id, state: "done", detail: "Filmed" }];
            if (jobs[f.id]) return [fromJob(f.id, label, sc.id, jobs[f.id], () => generateClip(f.id))];
            if (f.fromCast && !project.cast?.still) return [{ id: f.id, label, sceneId: sc.id, state: "waiting", detail: "Waits for the cast photo" }];
            return [{ id: f.id, label, sceneId: sc.id, state: "idle", detail: "Not filmed yet" }];
          }
          return [];
        }),
      ];

  const fx: FootageControls = {
    available: footageInfo.available,
    costPerClip: money(footageInfo.costPerClip),
    clipFor: (id) => (id ? project.footage.find((f) => f.id === id) : undefined),
    jobFor: (id) => (id ? jobs[id] : undefined),
    usedBy: (id) => (id ? project.scenes.filter((s) => s.footageId === id).length : 0),
    setPrompt: setScenePrompt,
    generate: (id) => generateClip(id),
    checkAgain,
    costPerHands: money(footageInfo.costPerHands),
    handsFor: (id) => (id ? project.hands.find((h) => h.id === id) : undefined),
    setHands: setStepHands,
    generateHands: (id) => generateHands(id),
    defaultHandsPrompt: handsPromptFrom(brief),
    film: project.template === "aifilm",
  };

  const sceneStart = (sceneId: string) => {
    let secs = 0;
    for (const s of project.scenes) {
      if (s.id === sceneId) break;
      secs += s.durationSec;
    }
    return secs;
  };

  const select = (sceneId: string) => {
    setSelected((cur) => (cur === sceneId ? null : sceneId));
    player.current?.seekTo(Math.round(sceneStart(sceneId) * project.format.fps));
  };

  const updateScene = (next: Scene) => {
    show({ ...project, scenes: project.scenes.map((s) => (s.id === next.id ? next : s)) });
    // Hold the preview on a moment that shows the edit: for a step, the zoom and the tap together.
    const into =
      next.type === "step" ? (next.tap ? Math.min(next.tap.atSec + 0.13, next.durationSec - 0.1) : Math.max(0, next.durationSec - 0.8)) : Math.min(1.5, next.durationSec - 0.1);
    player.current?.pause();
    player.current?.seekTo(Math.round((sceneStart(next.id) + into) * project.format.fps));
  };

  const stepIds = project.scenes.filter((s) => s.type === "step").map((s) => s.id);
  // The structure is fixed for every template: only the app steps can move, and only while 3 remain.
  const movable = stepIds;

  const moveScene = (id: string, by: -1 | 1) => {
    const other = movable[movable.indexOf(id) + by];
    if (!other) return;
    const scenes = [...project.scenes];
    const a = scenes.findIndex((s) => s.id === id);
    const b = scenes.findIndex((s) => s.id === other);
    [scenes[a], scenes[b]] = [scenes[b], scenes[a]];
    show({ ...project, scenes });
  };

  const canRemove = (s: Scene) => s.type === "step" && stepIds.length > 3;

  const removeScene = (id: string) => {
    show(pruneFootage({ ...project, scenes: rebalanceSteps(project.scenes.filter((s) => s.id !== id)) }));
    setSelected(null);
  };

  const freeId = (type: string) => {
    let n = project.scenes.filter((s) => s.type === type).length + 1;
    while (project.scenes.some((s) => s.id === `${type}${n}`)) n++;
    return `${type}${n}`;
  };

  /**
   * Switch the opening between a text card and a full-screen AI footage shot.
   * The copy carries over, and an existing clip is reused, so no extra clip is made.
   */
  const setHookKind = (kind: "hook" | "footage") => {
    const first = project.scenes[0];
    if (!first || first.type === kind || (first.type !== "hook" && first.type !== "footage")) return;
    let footage = project.footage;
    let next: Scene;
    if (kind === "footage") {
      let clipId = first.footageId;
      if (!clipId) {
        let n = footage.length + 1;
        while (footage.some((f) => f.id === `f${n}`)) n++;
        clipId = `f${n}`;
        footage = [...footage, { id: clipId, prompt: cleanPrompt(brief) || "Friends laughing on a sunny city street, slow handheld tracking shot, warm evening light." }];
      }
      const caption = cleanCopyShort(first.type === "hook" ? first.headline : "");
      next = { id: first.id, type: "footage", durationSec: first.durationSec, footageId: clipId, ...(caption ? { caption } : {}) };
    } else {
      const headline = first.type === "footage" ? first.caption : "";
      next = { id: first.id, type: "hook", durationSec: first.durationSec, headline: headline || "See it in action", ...(first.footageId ? { footageId: first.footageId } : {}) };
    }
    show({ ...project, footage, scenes: [next, ...project.scenes.slice(1)] });
  };

  const addStep = () => {
    const used = new Set(project.scenes.flatMap((s) => (s.type === "step" ? [s.assetId] : [])));
    const asset = project.assets.find((a) => !used.has(a.id)) ?? project.assets[0];
    if (!asset) return;
    // A new step joins the shared step background, if there is one.
    const shared = project.scenes.find((s) => s.type === "step" && s.footageId)?.footageId;
    const scene: StepScene = {
      id: freeId("step"),
      type: "step",
      durationSec: 3,
      assetId: asset.id,
      caption: asset.label || "New step",
      transition: "slide",
      ...(shared ? { footageId: shared } : {}),
    };
    // New steps go after the last step, so the reward and CTA stay at the end.
    const after = project.scenes.reduce((at, s, i) => (s.type === "step" || s.type === "hook" ? i : at), -1);
    const scenes = [...project.scenes];
    scenes.splice(after + 1, 0, scene);
    show({ ...project, scenes: rebalanceSteps(scenes) });
    setSelected(scene.id);
  };

  /** Keep a copy of an ad so it can be brought back. Skips the untouched sample and exact repeats. */
  const snapshot = (label: string, p: Project = project) => {
    if (p === sampleProject) return;
    const body = JSON.stringify(p);
    setVersions((all) => (all[0] && JSON.stringify(all[0].project) === body ? all : [{ id: versionId.current++, label, at: Date.now(), project: p }, ...all].slice(0, 12)));
  };

  const restore = (v: Version) => {
    snapshot("Before restoring an earlier version");
    show(v.project);
    setSelected(null);
    clearStress();
    setNotice(null);
    player.current?.seekTo(0);
  };

  /** Three other wordings for one scene. The request carries the rest of the ad as context only. */
  const suggest = async (scene: Scene, direction: string): Promise<CopyOption[]> => {
    const asset = "assetId" in scene && scene.assetId ? project.assets.find((a) => a.id === scene.assetId) : undefined;
    const { options } = await postAi<{ options: CopyOption[] }>("/api/suggest", {
      brief,
      appName: project.brand.name,
      direction,
      scene: {
        type: scene.type,
        headline: sceneCopy(scene),
        subline: (scene.type === "hook" || scene.type === "cta" ? scene.subline : "") ?? "",
        buttonLabel: scene.type === "cta" ? scene.buttonLabel : "",
      },
      ...(asset ? { screen: { label: asset.label, texts: asset.elements.flatMap((e) => (e.text ? [e.text] : [])).slice(0, 20) } } : {}),
      ad: project.scenes.map((s) => ({
        type: s.type,
        copy: s.type === "cta" ? `${s.headline} [${s.buttonLabel}]` : s.type === "hook" && s.subline ? `${s.headline} / ${s.subline}` : sceneCopy(s) || "(AI footage, no caption)",
        current: s.id === scene.id,
      })),
    });
    return options;
  };

  /** Ask the AI to change the current ad. On any failure the ad is left exactly as it was. */
  const revise = async (requested?: string, toTemplate?: TemplateId, toStructure?: Structure) => {
    const request = (requested ?? change).trim();
    if (!request || busy) return;
    setBusy("planning");
    setNotice(null);
    const before = currentPlan(project);
    // Keep the ad's structure (as edited) through the revision; a mode switch films or unfilms its ends.
    const now = toStructure ?? structureOf(project);
    const revisedStructure = now ? forMode(now, (toTemplate ?? project.template) === "aifilm") : undefined;
    try {
      const screens = project.assets.map((a) => ({
        id: a.id,
        label: a.label,
        summary: "",
        elements: a.elements.map((e) => ({ id: e.id, kind: e.kind, label: e.label, ...(e.text ? { text: e.text } : {}) })),
      }));
      const { plan } = await postAi<{ plan: AdPlan }>("/api/plan", {
        brief,
        appName: project.brand.name,
        screens,
        template: toTemplate ?? project.template,
        ...(revisedStructure ? { structure: revisedStructure } : {}),
        media: await mediaForPlan(project.media),
        revise: { request, current: before },
      });
      const built = keepStepEdits(
        assembleProject({ id: project.id, plan, assets: project.assets, brand: project.brand, footage: project.footage, hands: project.hands, cast: project.cast, media: project.media, structure: revisedStructure }),
        project,
        before,
        plan,
      );
      if (checkStructure(built).some((i) => i.level === "error")) throw new Error("The revised ad did not fit the template.");
      snapshot(`Before the revision "${request}"`);
      show(built);
      setSelected(null);
      if (!requested) setChange("");
      void runQaFor(built, tampered);
      if (autoFootage) generateMissing(built);
    } catch (err) {
      setNotice({ tone: "warn", text: `The AI could not revise the ad: ${err instanceof Error ? err.message : "unknown error"} Your ad is unchanged, and you can still edit it by hand below.` });
    }
    setBusy(null);
  };

  /* ---------------- Editing straight on the preview ---------------- */

  const sceneAtFrame = (frame: number) => {
    let end = 0;
    for (const s of project.scenes) {
      end += Math.max(1, Math.round(s.durationSec * project.format.fps));
      if (frame < end) return s.id;
    }
    return project.scenes[project.scenes.length - 1]?.id ?? null;
  };

  const fieldValue = (sceneId: string, field: EditableField): string => {
    if (field === "brandName") return project.brand.name;
    const s = project.scenes.find((x) => x.id === sceneId);
    if (!s) return "";
    if (field === "caption") return s.type === "step" ? s.caption : s.type === "footage" ? (s.caption ?? "") : "";
    if (field === "headline") return s.type === "hook" || s.type === "reward" || s.type === "cta" ? s.headline : "";
    if (field === "subline") return s.type === "hook" || s.type === "cta" ? (s.subline ?? "") : "";
    return s.type === "cta" ? s.buttonLabel : "";
  };

  const fieldMax = (sceneId: string, field: EditableField) => {
    const type = project.scenes.find((x) => x.id === sceneId)?.type;
    if (field === "brandName") return 30;
    if (field === "buttonLabel") return 24;
    if (field === "subline") return type === "hook" ? 80 : 60;
    if (field === "headline") return type === "reward" ? 40 : type === "cta" ? 50 : 60;
    return 60;
  };

  /** Write one piece of copy without moving the preview, so the frame you are editing stays put. */
  const setField = (sceneId: string, field: EditableField, value: string) => {
    if (field === "brandName") {
      show({ ...project, brand: { ...project.brand, name: value } });
      return;
    }
    show({
      ...project,
      scenes: project.scenes.map((s) => {
        if (s.id !== sceneId) return s;
        if (field === "caption" && (s.type === "step" || s.type === "footage")) return { ...s, caption: value };
        if (field === "headline" && (s.type === "hook" || s.type === "reward" || s.type === "cta")) return { ...s, headline: value };
        if (field === "subline" && (s.type === "hook" || s.type === "cta")) {
          const next = { ...s };
          if (value) next.subline = value;
          else delete next.subline;
          return next;
        }
        if (field === "buttonLabel" && s.type === "cta") return { ...s, buttonLabel: value };
        return s;
      }),
    });
  };

  const openEditorFor = (sceneId: string | null) => {
    if (!sceneId) return;
    setTab("edit");
    setSelected(sceneId);
    // After the editor renders, bring it into view.
    setTimeout(() => document.querySelector(".inspector .ibody")?.scrollTo({ top: 0, behavior: "smooth" }), 60);
  };

  /** Click on the preview: text opens an edit box on the spot; the phone or anything else opens that scene's editor. */
  const onStageClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    if (target.closest(".inline-edit")) return;
    const fieldEl = target.closest<HTMLElement>("[data-field]");
    const inVideo = fieldEl || target.closest("[data-phone]") || target.closest(".stagewrap .__remotion-player, .stagewrap [data-scene]");
    // Leave the player's own controls (play, scrubber, volume, fullscreen) alone.
    if (!fieldEl && target.closest("button, input, [role=slider]")) return;
    if (!inVideo && !target.closest(".stagewrap")) return;
    player.current?.pause();
    const frame = player.current?.getCurrentFrame() ?? 0;
    if (fieldEl && e.currentTarget) {
      const sceneId = fieldEl.dataset.scene!;
      const field = fieldEl.dataset.field as EditableField;
      const box = e.currentTarget.getBoundingClientRect();
      const r = fieldEl.getBoundingClientRect();
      const width = Math.min(box.width - 16, Math.max(220, r.width + 24));
      const left = Math.min(box.width - width - 8, Math.max(8, r.left - box.left + r.width / 2 - width / 2));
      setInline({ sceneId, field, top: Math.max(8, r.top - box.top - 6), left, width, original: fieldValue(sceneId, field) });
      setTab("edit");
      setSelected(sceneId);
      return;
    }
    setInline(null);
    openEditorFor(sceneAtFrame(frame));
  };

  // Still the built-in sample (edited or not), as opposed to an ad generated from uploads.
  const isSample = project.id === sampleProject.id;
  const TABS: { id: Tab; label: string; status: string; tone: "" | "good" | "warn" | "bad" }[] = [
    { id: "create", label: "Create", status: isSample ? "Start here" : "Ad generated", tone: isSample ? "" : "good" },
    {
      id: "edit",
      label: "Edit",
      status: errorCount ? `${errorCount} to fix` : "Ready",
      tone: errorCount ? "bad" : "good",
    },
    {
      id: "check",
      label: "Check",
      status:
        qa.status === "running"
          ? "Checking…"
          : qa.status === "failed"
            ? "Could not run"
            : qa.status === "done"
              ? qa.key !== shownKey
                ? "Out of date"
                : qa.report.verdict === "pass"
                  ? "Passed"
                  : qa.report.verdict === "warn"
                    ? "Passed, with warnings"
                    : `${qa.report.counts.fail} problem${qa.report.counts.fail === 1 ? "" : "s"}`
              : "Not run yet",
      tone: qa.status === "done" && qa.key === shownKey ? (qa.report.verdict === "fail" ? "bad" : qa.report.verdict === "warn" ? "warn" : "good") : "",
    },
    { id: "export", label: "Export", status: exportBlocked ? "Blocked" : "Ready", tone: exportBlocked ? "bad" : "" },
  ];
  const qaTab = TABS[2];
  const report = qa.status === "done" && qa.key === shownKey ? qa.report : null;
  const firstProblem = report ? groupProblems(allFindings(report)).find((g) => g.closeup) : undefined;
  const autoLens: LensView | null = firstProblem?.closeup
    ? { id: `p:${firstProblem.key}`, title: firstProblem.where, note: firstProblem.messages[0], level: firstProblem.level, expected: firstProblem.closeup.expectedUrl, actual: firstProblem.closeup.actualUrl, diff: firstProblem.closeup.diffUrl }
    : null;
  const picked = lensPick && lensPick.key === shownKey ? lensPick.view : null;
  const lens: LensView | null = tab !== "check" || picked === "closed" ? null : (picked ?? autoLens);
  const enlarge = (v: LensView) => setLensPick({ key: shownKey, view: v });
  // Per scene: the worst QA result, shown as a badge on the timeline.
  const qaFor = (sceneId: string): "fail" | "warn" | "pass" | null => {
    if (qa.status !== "done" || qa.key !== shownKey) return null;
    const r = qa.report.scenes.find((x) => x.sceneId === sceneId);
    if (!r) return null;
    return r.findings.some((f) => f.level === "fail") ? "fail" : r.findings.some((f) => f.level === "warn") ? "warn" : "pass";
  };
  const shotFor = (sceneId: string) => filmShots.find((f) => f.sceneId === sceneId);
  const selScene = project.scenes.find((x) => x.id === selected);
  let step = 0;
  let selLabel = "";
  {
    let n = 0;
    for (const x of project.scenes) {
      if (x.type === "step") n++;
      if (x.id === selected) selLabel = x.type === "step" ? `Step ${n}` : LABEL[x.type];
    }
  }

  const askBar = (
    <div className="askbar">
      <span className="askicon" aria-hidden>
        ✦
      </span>
      <input
        value={change}
        maxLength={300}
        disabled={!!busy}
        aria-label="Ask the AI for a change"
        placeholder="Ask the AI for a change: make the hook punchier, lead with the price…"
        onChange={(e) => setChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") void revise();
        }}
      />
      <button type="button" className="primary small" disabled={!!busy || !change.trim()} onClick={() => void revise()}>
        {busy === "planning" && change.trim() ? "Changing…" : "Change it"}
      </button>
    </div>
  );

  return (
    <main className={`ws ${tab === "create" ? "creating" : "editing"}`}>
      <header className="wsbar">
        <button type="button" className="brandmark" onClick={() => setTab(isSample && tab === "create" ? "edit" : "create")} title="New ad">
          <span className="logo" aria-hidden>
            ▶
          </span>
          UI Ad Agent
        </button>
        {tab !== "create" && (
          <>
            <div className="adname">
              <strong>{project.name}</strong>
              <small>
                {project.template === "aifilm" ? "AI film" : "Studio"}
                {project.structure ? ` · ${project.structure.name}` : ""} · {totalSeconds(project).toFixed(1)}s
              </small>
            </div>
            <div className="wsactions">
              <button type="button" className={`qapill ${qaTab.tone}`} onClick={() => setTab("check")}>
                <span className="dot" aria-hidden />
                {qa.status === "done" && qa.key === shownKey && qa.report.verdict === "pass" ? "UI untouched" : qaTab.status}
              </button>
              <button type="button" className="secondary small" disabled={!!busy} onClick={() => setTab("create")}>
                New ad
              </button>
              <button type="button" className="primary small" onClick={() => setTab("export")}>
                Export
              </button>
            </div>
          </>
        )}
      </header>

      {tab === "create" ? (
        <section className="createview">
          <div className="createhead">
            <h1>Make an ad from your app screens</h1>
          </div>
          {notice && (
            <div className={`notice ${notice.tone}`}>
              <span>{notice.text}</span>
              <button type="button" className="close" aria-label="Dismiss" onClick={() => setNotice(null)}>
                ×
              </button>
            </div>
          )}
          <NewAdPanel
            uploads={uploads}
            setUploads={setUploads}
            brief={brief}
            setBrief={setBrief}
            appName={appName}
            setAppName={setAppName}
            busy={busy}
            onGenerate={generate}
            template={template}
            setTemplate={setTemplate}
            footageAvailable={footageInfo.available}
            autoFootage={autoFootage}
            setAutoFootage={setAutoFootage}
            costPerClip={money(footageInfo.costPerClip)}
            costPerHands={money(footageInfo.costPerHands)}
            costPerFilm={`${money(0.04 + footageInfo.costPerHands * 5)} to ${money(0.04 + footageInfo.costPerHands * 6)}`}
            media={media}
            setMedia={setMedia}
            structure={structure}
            setStructure={setStructure}
          />
          <p className="hint spaced">
            {isSample ? "Not ready yet? " : ""}
            <button type="button" className="link" onClick={() => setTab("edit")}>
              {isSample ? "Explore a sample ad for an invented app" : "Back to your ad"}
            </button>
          </p>
        </section>
      ) : (
        <div className="wsgrid">
          <div className="wsleft">
          <section className="wsstage">
            {lens && (
              <div className={`lens ${lens.level}`}>
                <div className="lenshead">
                  <span className="lensicon" aria-hidden>
                    {lens.level === "fail" ? "✕" : lens.level === "warn" ? "!" : "✓"}
                  </span>
                  <div>
                    <strong>{lens.title}</strong>
                    {lens.note && <span>{lens.note}</span>}
                  </div>
                  <button type="button" className="secondary small" onClick={() => setLensPick({ key: shownKey, view: "closed" })}>
                    Back to the video
                  </button>
                </div>
                <Compare key={lens.id} big expected={lens.expected} actual={lens.actual} diff={lens.diff} label={lens.title} />
                <p className="hint">Drag the line across the picture: your screenshot is on the left, the video on the right. Anything that changed jumps as the line passes.</p>
              </div>
            )}
            <div className="stagewrap" onClick={onStageClick} hidden={!!lens}>
              <Player
                ref={player}
                component={AdVideo}
                inputProps={{ project: shown }}
                durationInFrames={totalFrames(project)}
                fps={project.format.fps}
                compositionWidth={project.format.width}
                compositionHeight={project.format.height}
                style={{ width: "min(400px, calc((100vh - 300px) * 0.5625))", aspectRatio: `${project.format.width} / ${project.format.height}`, borderRadius: 18, overflow: "hidden" }}
                controls
                loop
                autoPlay
                clickToPlay={false}
                acknowledgeRemotionLicense
              />
              {inline && (
                <div className="inline-edit" style={{ top: inline.top, left: inline.left, width: inline.width }}>
                  <textarea
                    autoFocus
                    rows={2}
                    value={fieldValue(inline.sceneId, inline.field)}
                    maxLength={fieldMax(inline.sceneId, inline.field)}
                    aria-label="Edit this text"
                    onChange={(e) => setField(inline.sceneId, inline.field, e.target.value.replace(/\n/g, " "))}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        setInline(null);
                      } else if (e.key === "Escape") {
                        setField(inline.sceneId, inline.field, inline.original);
                        setInline(null);
                      }
                    }}
                  />
                  <div className="inline-bar">
                    <span>
                      {fieldValue(inline.sceneId, inline.field).length}/{fieldMax(inline.sceneId, inline.field)} · Enter to keep, Esc to undo
                    </span>
                    <button type="button" className="done" onClick={() => setInline(null)}>
                      Done
                    </button>
                  </div>
                </div>
              )}
            </div>
            {!lens && <p className="stagehint">Click text in the video to change it, or the phone to edit that scene.</p>}
          </section>
          <footer className="wstimeline">
            <ol className="filmstrip" aria-label="Scenes">
              {project.scenes.map((sc) => {
                const label = sc.type === "step" ? `Step ${++step}` : LABEL[sc.type];
                const q = qaFor(sc.id);
                const shot = shotFor(sc.id);
                return (
                  <li key={sc.id} className={`frame t-${sc.type}${sc.id === selected ? " sel" : ""}`} style={{ flexGrow: sc.durationSec }}>
                    <button
                      type="button"
                      onClick={() => {
                        setTab("edit");
                        select(sc.id);
                      }}
                      aria-pressed={sc.id === selected}
                    >
                      <span className="fl">
                        <strong>{label}</strong>
                        <small>{sc.durationSec}s</small>
                      </span>
                      <span className="fc">{sceneCopy(sc) || (sc.type === "footage" ? "Filmed opening" : "")}</span>
                      <span className="fb">
                        {q && <span className={`qb ${q}`} title={q === "pass" ? "QA: the UI here matches your screenshot" : "QA found something here"}>{q === "fail" ? "✕ QA" : q === "warn" ? "! QA" : "✓ QA"}</span>}
                        {shot && shot.state !== "done" && <span className={`sb ${shot.state}`}>{shot.state === "working" ? "filming" : shot.state === "failed" ? "failed" : "not filmed"}</span>}
                      </span>
                    </button>
                  </li>
                );
              })}
              <li className="addframe">
                <button type="button" disabled={!!busy || stepIds.length >= 4 || project.assets.length === 0} onClick={addStep} title="Add a step (3 or 4 steps; lengths adjust to stay at 15 to 20 seconds)">
                  + Step
                </button>
              </li>
            </ol>
            {askBar}
          </footer>
          </div>

          <aside className="inspector">
            <nav className="itabs" aria-label="Panels">
              {(["edit", "check", "export"] as const).map((t) => (
                <button key={t} type="button" className={tab === t ? "on" : ""} onClick={() => setTab(t)}>
                  {t === "edit" ? "Edit" : t === "check" ? "Check" : "Export"}
                  {t === "check" && qaTab.tone && <span className={`tdot ${qaTab.tone}`} aria-hidden />}
                  {t === "edit" && errorCount > 0 && <span className="tdot bad" aria-hidden />}
                </button>
              ))}
            </nav>
            <div className="ibody">
              {notice && (
                <div className={`notice ${notice.tone}`}>
                  <span>{notice.text}</span>
                  <button type="button" className="close" aria-label="Dismiss" onClick={() => setNotice(null)}>
                    ×
                  </button>
                </div>
              )}

              {tab === "edit" && selScene && (
                <>
                  <div className="ihead">
                    <button type="button" className="link" onClick={() => setSelected(null)}>
                      ← All scenes
                    </button>
                    <span className={`tag ${selScene.type}`}>{selLabel}</span>
                  </div>
                  <SceneEditor
                    key={selScene.id}
                    scene={selScene}
                    onSuggest={suggest}
                    assets={project.assets}
                    media={project.media}
                    onChange={updateScene}
                    onMove={movable.includes(selScene.id) ? (by) => moveScene(selScene.id, by) : undefined}
                    canMoveUp={movable.indexOf(selScene.id) > 0}
                    canMoveDown={movable.indexOf(selScene.id) >= 0 && movable.indexOf(selScene.id) < movable.length - 1}
                    onRemove={canRemove(selScene) ? () => removeScene(selScene.id) : undefined}
                    onHookKind={selScene.id === project.scenes[0]?.id ? setHookKind : undefined}
                    fx={fx}
                  />
                </>
              )}

              {tab === "edit" && !selScene && (
                <>
                  {shownIssues.length > 0 && (
                    <div className={`fixbox ${errorCount ? "bad" : "warn"}`}>
                      <strong>{errorCount ? "Fix before exporting" : "Worth a look"}</strong>
                      <ul>
                        {shownIssues.map((i, n) => (
                          <li key={n} className={i.level}>
                            {i.message}
                            {i.sceneId && (
                              <button type="button" className="link" onClick={() => openEditorFor(i.sceneId!)}>
                                Show me
                              </button>
                            )}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {film && (
                    <>
                      <FilmProgress
                        shots={filmShots}
                        costPerShot={money(footageInfo.costPerHands)}
                        available={footageInfo.available}
                        onOpen={(id) => openEditorFor(id)}
                        onFilmAll={() => generateMissing()}
                        filmAllCost={`about ${money(missingCost + (project.cast && !project.cast.still ? 0.04 : 0))}`}
                      />
                      {project.cast && (
                        <details className="more cast">
                          <summary>Who is in the film</summary>
                          <CastPanel cast={project.cast} job={jobs.cast} available={footageInfo.available} costPerFilm={money(0.04 + footageInfo.costPerHands * (project.footage.length + project.hands.length))} onRecast={recast} onMake={() => makeCast(project)} />
                        </details>
                      )}
                    </>
                  )}
                  <div className="overview">
                    <h2>Your ad</h2>
                    <p className="hint">Pick a scene in the timeline below to edit it, or click straight on the video. Use the box under the timeline to ask the AI for a change in your own words.</p>
                    {project.structure && (
                      <div className="picked">
                        <label className="field">
                          <span>Template{project.structure.why ? " (picked by AI)" : ""}</span>
                          <select
                            value={PRESETS.find((p) => p.angle === project.structure?.angle)?.id ?? ""}
                            disabled={!!busy || project === sampleProject}
                            onChange={(e) => {
                              const to = PRESETS.find((p) => p.id === e.target.value);
                              if (to) void revise(`Switch this ad to the ${to.name} template: ${to.blurb}`, undefined, to);
                            }}
                          >
                            {!PRESETS.some((p) => p.angle === project.structure?.angle) && <option value="">{project.structure.name}</option>}
                            {PRESETS.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.name}
                              </option>
                            ))}
                          </select>
                        </label>
                        {project.structure.why && <p className="hint">✦ {project.structure.why}</p>}
                      </div>
                    )}
                    <dl className="facts">
                      <div>
                        <dt>Made as</dt>
                        <dd>{project.template === "aifilm" ? "AI film" : "Studio"}</dd>
                      </div>
                      <div>
                        <dt>Structure</dt>
                        <dd>{project.structure?.name ?? "Custom"}</dd>
                      </div>
                      <div>
                        <dt>Length</dt>
                        <dd>{totalSeconds(project).toFixed(1)}s</dd>
                      </div>
                      <div>
                        <dt>Screens</dt>
                        <dd>{project.assets.length}</dd>
                      </div>
                    </dl>
                  </div>

                  <details className="more look" open>
                    <summary>Look and feel</summary>
                    <div className="settings">
                      <label className="field">
                        <span>Made as</span>
                        <select
                          value={project.template === "aifilm" ? "aifilm" : "walkthrough"}
                          disabled={!!busy || project === sampleProject}
                          onChange={(e) => {
                            const to = e.target.value as TemplateId;
                            void revise(`Switch this ad to ${to === "aifilm" ? "an AI film" : "Studio"}: ${TEMPLATES[to].blurb} Keep the copy, steps and taps that still fit.`, to);
                          }}
                        >
                          <option value="walkthrough">Studio</option>
                          <option value="aifilm" disabled={!footageInfo.available}>
                            AI film
                          </option>
                        </select>
                      </label>
                      <div className="field">
                        <span>Motion</span>
                        <div className="modes" role="group" aria-label="Motion feel">
                          {(["calm", "snappy", "bouncy"] as const).map((m) => (
                            <button key={m} type="button" className={project.motion === m ? "on" : ""} onClick={() => show({ ...project, motion: m })}>
                              {m[0].toUpperCase() + m.slice(1)}
                            </button>
                          ))}
                        </div>
                      </div>
                      <label className="field">
                        <span>Brand colour</span>
                        <input
                          type="color"
                          value={/^#[0-9a-f]{6}$/i.test(project.brand.primary) ? project.brand.primary : "#000000"}
                          onChange={(e) => show({ ...project, brand: { ...project.brand, primary: e.target.value.toUpperCase(), onPrimary: luminance(e.target.value) > 0.45 ? "#14201F" : "#FFFFFF" } })}
                        />
                      </label>
                      <label className="field">
                        <span>Font for the ad&apos;s text</span>
                        <select value={project.brand.font ?? "helvetica"} onChange={(e) => show({ ...project, brand: { ...project.brand, font: e.target.value as FontId } })}>
                          {FONT_IDS.map((f) => (
                            <option key={f} value={f} style={{ fontFamily: fontStack(f) }}>
                              {FONTS[f].label}
                            </option>
                          ))}
                        </select>
                      </label>
                      <div className="field">
                        <span>Text size</span>
                        <div className="modes" role="group" aria-label="Text size">
                          {TEXT_SIZES.map((t) => (
                            <button key={t.label} type="button" className={(project.brand.textScale ?? 1) === t.scale ? "on" : ""} onClick={() => show({ ...project, brand: { ...project.brand, textScale: t.scale } })}>
                              {t.label}
                            </button>
                          ))}
                        </div>
                      </div>
                      <div className="field">
                        <span>Text outline</span>
                        <div className="modes" role="group" aria-label="Text outline">
                          {OUTLINES.map((o) => (
                            <button
                              key={o.label}
                              type="button"
                              className={(project.brand.outline?.width ?? 0) === o.width ? "on" : ""}
                              onClick={() => show({ ...project, brand: { ...project.brand, outline: { width: o.width, color: project.brand.outline?.color ?? "#14201F" } } })}
                            >
                              {o.label}
                            </button>
                          ))}
                        </div>
                      </div>
                      <div className="colourrow">
                        {(project.brand.outline?.width ?? 0) > 0 && (
                          <label className="field">
                            <span>Outline colour</span>
                            <input
                              type="color"
                              value={/^#[0-9a-f]{6}$/i.test(project.brand.outline?.color ?? "") ? project.brand.outline!.color : "#14201F"}
                              onChange={(e) => show({ ...project, brand: { ...project.brand, outline: { width: project.brand.outline?.width ?? 8, color: e.target.value.toUpperCase() } } })}
                            />
                          </label>
                        )}
                        <label className="field">
                          <span>Text colour</span>
                          <input type="color" value={/^#[0-9a-f]{6}$/i.test(project.brand.text) ? project.brand.text : "#14201F"} onChange={(e) => show({ ...project, brand: { ...project.brand, text: e.target.value.toUpperCase() } })} />
                        </label>
                        <label className="field">
                          <span>Text on brand colour</span>
                          <input type="color" value={/^#[0-9a-f]{6}$/i.test(project.brand.onPrimary) ? project.brand.onPrimary : "#FFFFFF"} onChange={(e) => show({ ...project, brand: { ...project.brand, onPrimary: e.target.value.toUpperCase() } })} />
                        </label>
                      </div>
                      <label className="field grow">
                        <span>Brand name on the end card</span>
                        <input value={project.brand.name} maxLength={30} onChange={(e) => show({ ...project, brand: { ...project.brand, name: e.target.value } })} />
                      </label>
                    </div>
                  </details>

                  <details className="more versions">
                    <summary>Versions ({versions.length})</summary>
                    <button type="button" className="secondary small" disabled={!!busy || project === sampleProject} onClick={() => snapshot("Saved by hand")}>
                      Save this version
                    </button>
                    {versions.length > 0 && (
                      <ul>
                        {versions.map((v) => {
                          const hook = v.project.scenes.find((x) => x.type === "hook");
                          return (
                            <li key={v.id}>
                              <div>
                                {v.label}
                                <small>
                                  {new Date(v.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })} · {v.project.name}
                                  {hook?.type === "hook" ? ` · "${hook.headline}"` : ""}
                                </small>
                              </div>
                              <button type="button" className="link" disabled={!!busy} onClick={() => restore(v)}>
                                Restore
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                    <p className="hint">A version is saved automatically before each Generate, change and Restore. Versions last until you close or reload this page.</p>
                  </details>
                </>
              )}

              {tab === "check" && (
                <>
                  {errorCount > 0 && <p className="hint warnText">Fix the {errorCount} item{errorCount === 1 ? "" : "s"} listed under Edit before running QA.</p>}
                  <QaPanel
                    qa={qa}
                    stale={qa.status === "done" && qa.key !== shownKey}
                    onRun={() => runQaFor(project, tampered)}
                    stress={stress}
                    stressNote={tampered?.note ?? null}
                    stressOptions={STRESS_KINDS.filter((k) => canStress(project, k) && (footageInfo.available || !PAID_STRESS.includes(k)))}
                    onStress={changeStress}
                    onOpenScene={(id) => openEditorFor(id)}
                    onEnlarge={enlarge}
                    disabled={!!busy || errorCount > 0}
                  />
                </>
              )}

              {tab === "export" && (
                <>
                  <h2>Export the video</h2>
                  <ul className="checklist">
                    <li className={errorCount ? "bad" : "good"}>{errorCount ? `Structure: ${errorCount} item${errorCount === 1 ? "" : "s"} to fix in Edit` : "Structure: matches the brief"}</li>
                    <li className={qaTab.tone === "good" ? "good" : qaTab.tone === "bad" ? "bad" : "warn"}>Fidelity QA: {qaTab.status.toLowerCase()}</li>
                    {project.footage.length > 0 && (
                      <li className={project.footage.every((f) => f.src) ? "good" : "warn"}>
                        AI footage: {project.footage.filter((f) => f.src).length} of {project.footage.length} clips ready
                        {project.footage.every((f) => f.src) ? "" : " (missing clips export as plain backgrounds)"}
                      </li>
                    )}
                    {tampered && <li className="bad">The stress test is on. Switch it off under Check to export.</li>}
                  </ul>
                  <ExportButton project={project} disabled={exportBlocked} />
                  <details className="raw">
                    <summary>Template data (advanced)</summary>
                    <p className="hint">Everything in this tool reads and writes this. Edit it and the video updates.</p>
                    <textarea value={json} onChange={(e) => applyJson(e.target.value)} spellCheck={false} />
                    {error && <p className="err">{error}</p>}
                  </details>
                </>
              )}
            </div>
          </aside>


        </div>
      )}
    </main>
  );
}
