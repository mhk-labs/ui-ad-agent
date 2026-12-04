"use client";

import { useRef, useState } from "react";
import { AdVideo } from "@/remotion/AdVideo";
import { ensureFont } from "@/lib/fonts";
import { totalFrames, type Project } from "@/lib/template";

type State =
  | { kind: "idle" }
  | { kind: "rendering"; progress: number }
  | { kind: "done"; url: string; fileName: string; sizeMb: number; seconds: number }
  | { kind: "failed"; message: string };

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "ad";

/**
 * MP4 export, rendered in the visitor's browser (WebCodecs) with the same
 * AdVideo component the preview uses. No server, so it works on a static deploy.
 */
export default function ExportButton({ project, disabled }: { project: Project; disabled?: boolean }) {
  const [state, setState] = useState<State>({ kind: "idle" });
  const abort = useRef<AbortController | null>(null);

  const start = async () => {
    if (state.kind === "done") URL.revokeObjectURL(state.url);
    const controller = new AbortController();
    abort.current = controller;
    setState({ kind: "rendering", progress: 0 });
    const started = performance.now();
    const { width, height, fps } = project.format;

    try {
      // Loaded on click so the encoder is not part of the first page load.
      const { canRenderMediaOnWeb, renderMediaOnWeb } = await import("@remotion/web-renderer");
      // The ad's own typeface must be loaded before the first frame is drawn.
      await ensureFont(project.brand.font);

      const check = await canRenderMediaOnWeb({ container: "mp4", videoCodec: "h264", width, height, muted: true });
      if (!check.canRender) {
        const why = check.issues.find((i) => i.severity === "error")?.message;
        setState({
          kind: "failed",
          message: `This browser cannot export video. Try a recent Chrome or Edge.${why ? ` (${why})` : ""}`,
        });
        return;
      }

      const result = await renderMediaOnWeb({
        composition: {
          id: "ad",
          component: AdVideo,
          width,
          height,
          fps,
          durationInFrames: totalFrames(project),
          defaultProps: { project },
        },
        inputProps: { project },
        container: "mp4",
        videoCodec: "h264",
        videoBitrate: "high",
        muted: true,
        signal: controller.signal,
        licenseKey: "free-license",
        onProgress: (p) => setState({ kind: "rendering", progress: p.progress }),
      });

      const blob = await result.getBlob();
      setState({
        kind: "done",
        url: URL.createObjectURL(blob),
        fileName: `${slug(project.name)}.mp4`,
        sizeMb: blob.size / 1_000_000,
        seconds: (performance.now() - started) / 1000,
      });
    } catch (err) {
      if (controller.signal.aborted) {
        setState({ kind: "idle" });
        return;
      }
      console.error(err);
      setState({
        kind: "failed",
        message: `Export failed: ${err instanceof Error ? err.message : "unknown error"}. The preview still works, so you can try again.`,
      });
    }
  };

  return (
    <div className="export">
      {state.kind === "rendering" ? (
        <>
          <div className="bar" role="progressbar" aria-valuenow={Math.round(state.progress * 100)} aria-valuemin={0} aria-valuemax={100}>
            <div style={{ width: `${Math.round(state.progress * 100)}%` }} />
          </div>
          <p className="hint">
            Rendering {Math.round(state.progress * 100)}%. Keep this tab open.{" "}
            <button type="button" className="link" onClick={() => abort.current?.abort()}>
              Cancel
            </button>
          </p>
        </>
      ) : (
        <button type="button" className="primary" onClick={start} disabled={disabled}>
          {state.kind === "done" ? "Export again" : "Export MP4"}
        </button>
      )}

      {state.kind === "done" && (
        <p className="ok">
          <a href={state.url} download={state.fileName}>
            Download {state.fileName}
          </a>{" "}
          <span className="hint">
            ({state.sizeMb.toFixed(1)} MB, rendered in {state.seconds.toFixed(0)}s)
          </span>
        </p>
      )}
      {state.kind === "failed" && <p className="err">{state.message}</p>}
      {disabled && state.kind !== "rendering" && <p className="hint">Fix the errors in the structure check to export.</p>}
    </div>
  );
}
