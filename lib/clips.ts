import { toModelImage } from "./images";
import type { Project } from "./template";

/**
 * Browser-only. Runs AI clip jobs: submit once, then poll until the clip is
 * ready, fails or is superseded. Polling outlives any one render, so the
 * bookkeeping lives here rather than in React state. There is one studio per
 * page, so module state is enough.
 */

/** `requestId` on a failed job means the clip may still finish: checking again costs nothing. */
export type ClipJob =
  | { state: "submitting" }
  | { state: "queued"; position: number }
  | { state: "running" }
  /** Hands-on only, after the clip arrives: following the screen, then placing the screenshot. */
  | { state: "tracking"; progress: number }
  | { state: "compositing"; progress: number }
  | { state: "failed"; message: string; requestId?: string };

type Status = { state: "queued"; position: number } | { state: "running" } | { state: "done"; url: string };

const POLL_MS = 4000;
// Seedance queue plus render took 2 to 7.5 minutes per clip in testing (17 Nov 2026).
const GIVE_UP_MS = 20 * 60_000;

const active = new Map<string, number>();
let seq = 0;
let latest: Project | null = null;

/** The studio calls this on every change, so a finished clip attaches to the current ad. */
export const rememberProject = (p: Project) => {
  latest = p;
};
export const latestProject = () => latest;

export const isClipActive = (footageId: string) => active.has(footageId);

/** Stop caring about a job (its description changed). The service may still finish it; the result is dropped. */
export const forgetClip = (footageId: string) => {
  active.delete(footageId);
};

async function post<T>(path: string, body: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  } catch {
    throw new Error("The server could not be reached.");
  }
  const json = await res.json().catch(() => null);
  if (!res.ok || !json) throw new Error(json?.message ?? "The video request failed.");
  return json as T;
}

/**
 * Generate one clip. Submits exactly once; a failed submit is reported, never
 * retried, because every submit is a paid generation. Pass `resume` (the
 * request id of an earlier job) to keep waiting for that job instead.
 */
export async function runClip(
  footageId: string,
  prompt: string,
  seconds: number,
  on: { job: (job: ClipJob | null) => void; done: (url: string) => void },
  resume?: string,
  /**
   * tap: a hands-on shot (a phone with a green screen), started from /api/handson.
   * cast: AI film, made from the cast photo so the same person appears.
   * Either way the clip comes from the image-to-video model, polled as kind "hands".
   */
  opts: { tap?: string; cast?: string; productImage?: string } = {},
) {
  const token = ++seq;
  active.set(footageId, token);
  const live = () => active.get(footageId) === token;
  const kind = opts.tap || opts.cast ? "hands" : "footage";

  let requestId: string;
  if (resume) requestId = resume;
  else {
    on.job({ state: "submitting" });
    try {
      ({ requestId } = opts.tap
        ? await post<{ requestId: string }>("/api/handson", { scene: prompt, tap: opts.tap, ...(opts.cast ? { cast: opts.cast } : {}) })
        : await post<{ requestId: string }>("/api/footage", {
            prompt,
            seconds,
            ...(opts.cast ? { cast: opts.cast } : {}),
            ...(opts.productImage ? { product: await referenceFor(opts.productImage) } : {}),
          }));
    } catch (err) {
      if (live()) {
        active.delete(footageId);
        on.job({ state: "failed", message: err instanceof Error ? err.message : "The clip could not be started." });
      }
      return;
    }
  }
  if (!live()) return;
  on.job({ state: "queued", position: 0 });

  const started = Date.now();
  let misses = 0;
  while (live()) {
    await new Promise((r) => setTimeout(r, POLL_MS));
    if (!live()) return;
    try {
      const st = await post<Status>("/api/footage/status", { requestId, kind });
      misses = 0;
      if (!live()) return;
      if (st.state === "done") {
        active.delete(footageId);
        on.job(null);
        on.done(st.url);
        return;
      }
      on.job(st.state === "queued" ? { state: "queued", position: st.position } : { state: "running" });
    } catch (err) {
      // A few failed checks in a row: stop polling, but keep the job so it can be checked again for free.
      if (++misses >= 3) {
        active.delete(footageId);
        on.job({ state: "failed", message: `Could not check on this clip: ${err instanceof Error ? err.message : "unknown error"}`, requestId });
        return;
      }
    }
    if (Date.now() - started > GIVE_UP_MS) {
      active.delete(footageId);
      on.job({ state: "failed", message: "Still generating after 20 minutes. It may finish later.", requestId });
      return;
    }
  }
}

/** Mark a long browser step (tracking, compositing) as running for a clip id, so it is not started twice. */
const busyLocal = new Set<string>();
export const isLocalBusy = (id: string) => busyLocal.has(id);
export async function withLocalBusy<T>(id: string, work: () => Promise<T>): Promise<T> {
  busyLocal.add(id);
  try {
    return await work();
  } finally {
    busyLocal.delete(id);
  }
}

/** Product photos already uploaded for the image model this session, by their local URL. */
const references = new Map<string, Promise<string>>();

/** Upload a product photo once (free) so AI film shots can match the real item. */
function referenceFor(src: string): Promise<string> {
  let ref = references.get(src);
  if (!ref) {
    ref = toModelImage(src).then(({ data, mediaType }) => post<{ url: string }>("/api/reference", { data, mediaType }).then((r) => r.url));
    ref.catch(() => references.delete(src));
    references.set(src, ref);
  }
  return ref;
}
