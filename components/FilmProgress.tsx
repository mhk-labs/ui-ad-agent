"use client";

import type React from "react";

/**
 * AI film: one place that shows how filming is going, shot by shot, in plain words.
 * Replaces the scattered status lines; each card opens its scene.
 */

export type FilmShot = {
  id: string;
  label: string;
  sceneId?: string;
  state: "done" | "working" | "waiting" | "idle" | "failed";
  detail: string;
  /** 0..1 when a browser step (finding the screen, placing the screenshot) is running. */
  progress?: number;
  /** A small picture once there is one (the cast photo). */
  thumb?: string;
  /** Paid: start this shot again. */
  retry?: () => void;
  /** What a retry costs, if not the usual price of a shot. */
  retryCost?: string;
  /** Free: keep waiting for a job that took too long. */
  checkAgain?: () => void;
};

export default function FilmProgress(props: { shots: FilmShot[]; costPerShot: string; available: boolean; onOpen: (sceneId: string) => void; onFilmAll?: () => void; filmAllCost?: string }) {
  const { shots } = props;
  const done = shots.filter((s) => s.state === "done").length;
  const working = shots.filter((s) => s.state === "working").length;
  const failed = shots.filter((s) => s.state === "failed").length;
  // Shots waiting on the cast photo start with it, so they count as still to film.
  const idle = shots.filter((s) => s.state === "idle" || s.state === "waiting").length;
  // In-progress shots count for half, so the bar moves as soon as filming starts.
  const share = shots.length ? (done + working * 0.5) / shots.length : 0;
  const allDone = done === shots.length;

  return (
    <div className={`filmprog${allDone ? " done" : ""}`}>
      <div className="fphead">
        <div>
          <strong>{allDone ? "Your film is ready" : working ? "Filming your ad" : failed ? "Some shots need another go" : "Ready to film"}</strong>
          <span>
            {allDone
              ? `All ${shots.length} shots are filmed, with your real screenshots placed on every phone.`
              : `${done} of ${shots.length} ready${working ? `, ${working} in progress (each takes 2 to 4 minutes)` : ""}${failed ? `, ${failed} failed` : ""}. The preview fills in as each one lands.`}
          </span>
        </div>
        {props.onFilmAll && idle > 0 && !working && (
          <button type="button" className="primary small" disabled={!props.available} onClick={props.onFilmAll}>
            Film {idle} shot{idle === 1 ? "" : "s"} ({props.filmAllCost})
          </button>
        )}
      </div>
      <div className="fpbar" aria-hidden>
        <i style={{ width: `${Math.round(share * 100)}%` }} />
      </div>
      <ShotList allDone={allDone}>
      <ol className="fpshots">
        {shots.map((s) => (
          <li key={s.id} className={s.state}>
            <button type="button" disabled={!s.sceneId} onClick={() => s.sceneId && props.onOpen(s.sceneId)} title={s.sceneId ? "Open this scene" : undefined}>
              {s.thumb ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={s.thumb} alt="" />
              ) : (
                <span className="fpicon" aria-hidden>
                  {s.state === "done" ? "✓" : s.state === "failed" ? "✕" : s.state === "working" ? "" : "•"}
                </span>
              )}
              <span className="fptext">
                <strong>{s.label}</strong>
                <span>{s.detail}</span>
              </span>
            </button>
            {s.progress !== undefined && (
              <div className="fpmini" aria-hidden>
                <i style={{ width: `${Math.round(s.progress * 100)}%` }} />
              </div>
            )}
            {s.state === "failed" && (s.checkAgain || s.retry) && (
              <div className="fpactions">
                {s.checkAgain && (
                  <button type="button" className="link" onClick={s.checkAgain}>
                    Check again (free)
                  </button>
                )}
                {s.retry && (
                  <button type="button" className="link" disabled={!props.available} onClick={s.retry}>
                    Try again ({s.retryCost ?? props.costPerShot})
                  </button>
                )}
              </div>
            )}
          </li>
        ))}
      </ol>
      </ShotList>
    </div>
  );
}

/** Once every shot is in, the cards fold away behind one line. */
function ShotList({ allDone, children }: { allDone: boolean; children: React.ReactNode }) {
  if (!allDone) return <>{children}</>;
  return (
    <details className="fpdone">
      <summary>See each shot</summary>
      {children}
    </details>
  );
}
