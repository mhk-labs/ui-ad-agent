"use client";

import { useState } from "react";
import type { Check, Finding, QaReport, SceneReport } from "@/lib/qa";
import { STRESS_LABEL, type StressKind } from "@/lib/tamper";

/** What the QA lens (the big view in the middle of the workspace) shows. */
export type LensView = { id: string; title: string; note?: string; level: "fail" | "warn" | "pass"; expected?: string; actual: string; diff?: string };

export type QaState = { status: "idle" } | { status: "running"; progress: string } | { status: "failed"; message: string } | { status: "done"; report: QaReport; key: string };

const ICON: Record<Finding["level"], string> = { fail: "✕", warn: "!", pass: "✓", info: "i" };

/**
 * The checks, named for what the brief asks QA to catch. Every finding belongs to
 * exactly one, so nothing QA found can be left out of the scorecard.
 */
const TILES: { id: string; title: string; catches: string; checks: Check[]; whenEmpty: string; emptyRan: boolean }[] = [
  { id: "layout", title: "Layout & icons", catches: "Moved or misaligned buttons, fake or changed icons, distorted screens", checks: ["pixels"], whenEmpty: "No frames could be compared", emptyRan: false },
  { id: "color", title: "Colours", catches: "Recoloured UI, shifted brand colours", checks: ["color"], whenEmpty: "No frames could be compared", emptyRan: false },
  { id: "text", title: "Text & prices", catches: "Changed prices and labels, read back from the video", checks: ["text"], whenEmpty: "No text was tagged on these screens", emptyRan: false },
  { id: "size", title: "Readable text", catches: "Text too small or too low in contrast, captions behind the phone", checks: ["legibility", "caption"], whenEmpty: "Everything is large and clear enough", emptyRan: true },
  { id: "aim", title: "Zoom & taps", catches: "Zooms cutting a price, taps off target or out of view", checks: ["zoom", "tap"], whenEmpty: "Every zoom and tap is on target", emptyRan: true },
  { id: "cta", title: "CTA style", catches: "End-card button that does not match the app, or text hard to read on it", checks: ["cta"], whenEmpty: "No app buttons were found to compare with", emptyRan: false },
  { id: "source", title: "Original files", catches: "Screenshots squashed or missing", checks: ["source"], whenEmpty: "Not checked", emptyRan: false },
];

type Located = Finding & { sceneId?: string; where: string };

/**
 * One picture that compares your screenshot with the video: drag the line across
 * (anything that disagrees jumps as it passes), flick between the two, or show the
 * differences in red.
 */
export function Compare({ expected, actual, diff, label, onEnlarge, big }: { expected?: string; actual: string; diff?: string; label: string; onEnlarge?: () => void; big?: boolean }) {
  const [mode, setMode] = useState<"swipe" | "flick" | "diff">(expected ? "swipe" : "diff");
  const [pos, setPos] = useState(50);
  return (
    <div className={`compare${big ? " big" : ""}`}>
      <div className={`cbox ${mode}`}>
        {mode === "diff" ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={diff ?? actual} alt={`Differences from your screenshot, marked in red: ${label}`} />
        ) : (
          <>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={expected ?? actual} alt={`Your screenshot: ${label}`} />
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img className="ctop" src={actual} alt={`The video: ${label}`} style={mode === "swipe" ? { clipPath: `inset(0 0 0 ${pos}%)` } : undefined} />
            {mode === "swipe" && (
              <>
                <span className="cline" style={{ left: `${pos}%` }} aria-hidden />
                <input className="cswipe" type="range" min={0} max={100} value={pos} aria-label="Drag to compare your screenshot with the video" onChange={(e) => setPos(Number(e.target.value))} />
              </>
            )}
          </>
        )}
      </div>
      {mode === "swipe" && (
        <div className="clegend" aria-hidden>
          <span>◀ Screenshot</span>
          <span>Video ▶</span>
        </div>
      )}
      {mode === "flick" && <div className="clegend single">Flicking between your screenshot and the video</div>}
      <div className="cmodes" role="group" aria-label="How to compare">
        {expected && (
          <button type="button" className={mode === "swipe" ? "on" : ""} onClick={() => setMode("swipe")}>
            Swipe
          </button>
        )}
        {expected && (
          <button type="button" className={mode === "flick" ? "on" : ""} onClick={() => setMode("flick")}>
            Flick
          </button>
        )}
        {diff && (
          <button type="button" className={mode === "diff" ? "on" : ""} onClick={() => setMode("diff")}>
            Differences
          </button>
        )}
        {onEnlarge && (
          <button type="button" className="enlarge" onClick={onEnlarge} title="Show this large in the middle">
            ⤢ View large
          </button>
        )}
      </div>
    </div>
  );
}

export function allFindings(report: QaReport): Located[] {
  return [...report.general.map((f) => ({ ...f, where: "Whole ad" })), ...report.scenes.flatMap((s) => s.findings.map((f) => ({ ...f, sceneId: s.sceneId, where: s.title })))];
}

function Tile({ tile, findings }: { tile: (typeof TILES)[number]; findings: Located[] }) {
  const mine = findings.filter((f) => tile.checks.includes(f.check));
  // Counted by place (a scene, or the whole ad), so one change seen in two frames is one problem.
  const places = (level: Finding["level"]) => new Set(mine.filter((f) => f.level === level).map((f) => f.sceneId ?? f.message)).size;
  const fails = places("fail");
  const warns = places("warn");
  const passes = places("pass");
  const skipped = mine.find((f) => f.level === "info");
  const state = fails ? "fail" : warns ? "warn" : passes || (!mine.length && tile.emptyRan) ? "pass" : "skip";
  const line = fails
    ? `${fails} problem${fails === 1 ? "" : "s"}`
    : warns
      ? `${warns} to look at`
      : passes
        ? `Passed${passes > 1 ? ` in ${passes} places` : ""}`
        : skipped
          ? skipped.message.replace(/^[^:]+:\s*/, "Skipped: ")
          : tile.whenEmpty;
  return (
    <li className={`tile ${state}`}>
      <span className="ticon" aria-hidden>
        {state === "fail" ? "✕" : state === "warn" ? "!" : state === "pass" ? "✓" : "–"}
      </span>
      <div>
        <strong>{tile.title}</strong>
        <span className="tline">{line}</span>
        <small>{tile.catches}</small>
      </div>
    </li>
  );
}

type Group = { key: string; level: "fail" | "warn"; where: string; sceneId?: string; messages: string[]; closeup?: Located["closeup"]; seen: Map<string, number> };

/** Problems grouped by place: everything QA saw wrong in one scene, with the clearest close-up. */
export function groupProblems(findings: Located[]): Group[] {
  const groups = new Map<string, Group>();
  for (const f of findings) {
    if (f.level !== "fail" && f.level !== "warn") continue;
    const key = f.sceneId ?? `whole:${f.message}`;
    const g = groups.get(key) ?? { key, level: f.level, where: f.where, sceneId: f.sceneId, messages: [], seen: new Map<string, number>() };
    if (f.level === "fail") g.level = "fail";
    // One line per kind of check: a second frame showing the same kind of problem is counted, not repeated.
    const kind = f.check;
    if (!g.seen.has(kind)) g.messages.push(f.message);
    g.seen.set(kind, (g.seen.get(kind) ?? 0) + 1);
    // A text close-up shows exactly the label that changed; prefer it.
    if (f.closeup && (!g.closeup || f.check === "text")) g.closeup = f.closeup;
    groups.set(key, g);
  }
  return [...groups.values()].sort((a, b) => (a.level === b.level ? 0 : a.level === "fail" ? -1 : 1));
}

function Problem({ f, onOpenScene, onEnlarge }: { f: Group; onOpenScene: (id: string) => void; onEnlarge: (v: LensView) => void }) {
  return (
    <li className={`problem ${f.level}`}>
      <div className="phead">
        <span className="lvl" aria-label={f.level}>
          {ICON[f.level]}
        </span>
        <div>
          <span className="where">{f.where}</span>
          {f.messages.map((m, i) => (
            <p key={i}>{m}</p>
          ))}
          {[...f.seen.values()].some((n) => n > 1) && <p className="seenmore">Seen in more than one moment of this scene.</p>}
        </div>
        {f.sceneId && (
          <button type="button" className="secondary small" onClick={() => onOpenScene(f.sceneId!)}>
            Show in editor
          </button>
        )}
      </div>
      {f.closeup && (
        <div className="closeup">
          <Compare
            expected={f.closeup.expectedUrl}
            actual={f.closeup.actualUrl}
            diff={f.closeup.diffUrl}
            label={f.where}
            onEnlarge={() => onEnlarge({ id: `p:${f.key}`, title: f.where, note: f.messages[0], level: f.level, expected: f.closeup!.expectedUrl, actual: f.closeup!.actualUrl, diff: f.closeup!.diffUrl })}
          />
          <p className="hint">Drag the line across: where your screenshot and the video disagree, things jump. Or flick between them.</p>
        </div>
      )}
    </li>
  );
}

function SceneDetails({ s, onOpenScene, onEnlarge }: { s: SceneReport; onOpenScene: (id: string) => void; onEnlarge: (v: LensView) => void }) {
  const level = s.findings.some((f) => f.level === "fail") ? "fail" : s.findings.some((f) => f.level === "warn") ? "warn" : "pass";
  return (
    <details className={`qascene ${level}`}>
      <summary>
        <span className={`dot ${level}`} aria-label={level} />
        <strong>{s.title}</strong>
        <span className="hint">
          {s.frames.length} frame{s.frames.length === 1 ? "" : "s"}
          {s.text.length ? ` · ${s.text.length} text${s.text.length === 1 ? "" : "s"} read` : ""}
        </span>
      </summary>
      <div className="qabody">
        <div className="qaframes">
          {s.frames.length > 0 && <p className="hint">Each picture is one moment of the video checked against your screenshot. Drag the line to compare.</p>}
          {s.frames.map((f, i) => (
            <figure key={i} className="trio">
              <figcaption className={f.issues ? "bad" : ""}>
                {f.view === "zoomed" ? "Zoomed in" : f.view === "filmed" ? "Filmed screen" : "Whole screen"} at {f.timeSec.toFixed(1)}s:{" "}
                {f.issues ? `${f.issues} area${f.issues === 1 ? " differs" : "s differ"}` : `matches (${(f.match * 100).toFixed(1)}%)`}
              </figcaption>
              <Compare
                expected={f.expectedUrl}
                actual={f.actualUrl}
                diff={f.diffUrl}
                label={`${s.title} at ${f.timeSec.toFixed(1)}s`}
                onEnlarge={() =>
                  onEnlarge({
                    id: `f:${s.sceneId}:${i}`,
                    title: `${s.title}, ${f.view === "zoomed" ? "zoomed in" : f.view === "filmed" ? "filmed screen" : "whole screen"} at ${f.timeSec.toFixed(1)}s`,
                    note: f.issues ? `${f.issues} area${f.issues === 1 ? " differs" : "s differ"} from your screenshot.` : `Matches your screenshot (${(f.match * 100).toFixed(1)}% of pixels).`,
                    level: f.issues ? "fail" : "pass",
                    expected: f.expectedUrl,
                    actual: f.actualUrl,
                    diff: f.diffUrl,
                  })
                }
              />
            </figure>
          ))}
        </div>
        <div className="qalist">
          <ul className="findings">
            {s.findings.map((f, i) => (
              <li key={i} className={f.level}>
                <span className="lvl" aria-label={f.level}>
                  {ICON[f.level]}
                </span>
                {f.message}
              </li>
            ))}
          </ul>
          {s.text.length > 0 && (
            <table>
              <thead>
                <tr>
                  <th>Text</th>
                  <th>Screenshot</th>
                  <th>Video</th>
                </tr>
              </thead>
              <tbody>
                {s.text.map((t, i) => (
                  <tr key={i} className={t.ok ? "" : "bad"}>
                    <td>{t.label}</td>
                    <td>{t.expected}</td>
                    <td>
                      {t.read || "(not readable)"}
                      {t.note && <small>{t.note}</small>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <button type="button" className="link" onClick={() => onOpenScene(s.sceneId)}>
            Open this scene in the editor
          </button>
        </div>
      </div>
    </details>
  );
}

export default function QaPanel(props: {
  qa: QaState;
  stale: boolean;
  onRun: () => void;
  stress: StressKind | null;
  stressNote: string | null;
  stressOptions: StressKind[];
  onStress: (kind: StressKind | null) => void;
  onOpenScene: (sceneId: string) => void;
  /** Show a comparison large in the middle of the workspace. */
  onEnlarge: (v: LensView) => void;
  disabled: boolean;
}) {
  const { qa, stale, onRun, stress, stressNote, stressOptions, onStress, onOpenScene, onEnlarge, disabled } = props;
  const running = qa.status === "running";
  const report = qa.status === "done" ? qa.report : null;
  const findings = report ? allFindings(report) : [];
  const problems = groupProblems(findings);
  const { stats } = report ?? { stats: { scenes: 0, frames: 0, texts: 0, screenshots: 0 } };

  return (
    <div className="qa">
      <div className="qabar">
        <button type="button" className={report && !stale ? "secondary" : "primary"} disabled={running || disabled} onClick={onRun}>
          {running ? "Checking…" : report ? "Run QA again" : "Run QA"}
        </button>
        {running && (
          <div className="qaprogress" role="status">
            <div className="track">
              <i />
            </div>
            <span>{qa.progress}</span>
          </div>
        )}
      </div>

      {qa.status === "failed" && <p className="err">{qa.message}</p>}
      {report && stale && !running && <p className="notice warn">The ad has changed since this check. Run QA again to check the new version.</p>}

      {report && (
        <div className={stale ? "report stale" : "report"}>
          <div className={`verdict ${report.verdict}`}>
            <span className="vicon" aria-hidden>
              {report.verdict === "fail" ? "✕" : report.verdict === "warn" ? "!" : "✓"}
            </span>
            <div>
              <strong>
                {report.verdict === "pass" && "Your UI is untouched"}
                {report.verdict === "warn" && `No changes to your UI, ${report.counts.warn} thing${report.counts.warn === 1 ? "" : "s"} to look at`}
                {report.verdict === "fail" && `${report.counts.fail} problem${report.counts.fail === 1 ? "" : "s"} found`}
              </strong>
              <span>
                Checked {stats.frames} frame{stats.frames === 1 ? "" : "s"} across {stats.scenes} scene{stats.scenes === 1 ? "" : "s"}
                {stats.texts ? ` and read back ${stats.texts} label${stats.texts === 1 ? "" : "s"} and price${stats.texts === 1 ? "" : "s"}` : ""}, against your {stats.screenshots} screenshot
                {stats.screenshots === 1 ? "" : "s"}.
              </span>
            </div>
          </div>

          <ul className="tiles">
            {TILES.map((t) => (
              <Tile key={t.id} tile={t} findings={findings} />
            ))}
          </ul>

          {problems.length > 0 && (
            <>
              <h3 className="qah">{report.verdict === "fail" ? "What is wrong" : "Worth a look"}</h3>
              <ul className="problems">
                {problems.map((g) => (
                  <Problem key={g.key} f={g} onOpenScene={onOpenScene} onEnlarge={onEnlarge} />
                ))}
              </ul>
            </>
          )}

          <h3 className="qah">Scene by scene</h3>
          <div className="qascenes">
            {report.scenes.map((s) => (
              <SceneDetails key={s.sceneId} s={s} onOpenScene={onOpenScene} onEnlarge={onEnlarge} />
            ))}
          </div>
        </div>
      )}

      {!report && !running && qa.status !== "failed" && (
        <p className="hint">
          QA renders real frames of your ad and compares the app UI in them with your screenshots: layout and icons, colours, text and prices, readable size, zooms and taps, and the CTA
          style.
        </p>
      )}

      <div className={`breakit${stress ? " on" : ""}`}>
        <div>
          <strong>Try to break it</strong>
          <span className="hint">Damage one screenshot on purpose and watch QA catch it. Export is off while this is on.</span>
        </div>
        <select value={stress ?? ""} disabled={running || disabled} aria-label="Stress test" onChange={(e) => onStress((e.target.value || null) as StressKind | null)}>
          <option value="">Off</option>
          {stressOptions.map((k) => (
            <option key={k} value={k}>
              {STRESS_LABEL[k]}
            </option>
          ))}
        </select>
        {stress && stressNote && <p className="stressnote">{stressNote}</p>}
      </div>
    </div>
  );
}
