import { z } from "zod";
import { FootageError, submitHandsClip } from "@/lib/footage";

// Making the opening photo takes a few seconds; the clip itself is only queued here.
export const maxDuration = 60;

const Body = z.object({
  scene: z.string().min(3).max(500),
  tap: z.enum(["top", "middle", "bottom", "bottom-left", "bottom-right", "top-left", "top-right", "middle-left", "middle-right"]),
  /** AI film: the cast photo, so the same person appears. */
  cast: z.string().url().max(500).optional(),
});

const STATUS = { unavailable: 503, credits: 402, busy: 429, failed: 502 } as const;

/** Start one hands-on shot (paid). The browser calls this only on a user action, and never resubmits on its own. */
export async function POST(request: Request) {
  let body: z.infer<typeof Body>;
  try {
    body = Body.parse(await request.json());
  } catch {
    return Response.json({ error: "failed", message: "The hands-on request was not valid." }, { status: 400 });
  }
  try {
    return Response.json(await submitHandsClip(body.scene, body.tap, body.cast));
  } catch (err) {
    const e = err instanceof FootageError ? err : new FootageError("failed", "The video request failed.");
    console.error("hands-on submit failed:", e.code, e.message);
    return Response.json({ error: e.code, message: e.message }, { status: STATUS[e.code] });
  }
}
