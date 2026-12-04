import { z } from "zod";
import { COST_PER_SECOND, FootageError, HANDS_COST, footageAvailable, submitCastClip, submitClip } from "@/lib/footage";

export const maxDuration = 30;

const Body = z.object({
  prompt: z.string().min(3).max(600),
  seconds: z.number().min(1).max(8),
  /** AI film: made from the cast photo (image to video), so the same person appears. */
  cast: z.string().url().max(500).optional(),
  /** AI film: a product photo (uploaded via /api/reference) the filmed item must match. */
  product: z.string().url().max(500).optional(),
});

const STATUS = { unavailable: 503, credits: 402, busy: 429, failed: 502 } as const;

/** Queue one AI clip. Each call is a paid generation, so the browser only calls this on a user click. */
export async function POST(request: Request) {
  let body: z.infer<typeof Body>;
  try {
    body = Body.parse(await request.json());
  } catch {
    return Response.json({ error: "failed", message: "The footage request was not valid." }, { status: 400 });
  }
  try {
    if (body.cast) {
      const { requestId } = await submitCastClip(body.prompt, body.cast, body.product);
      return Response.json({ requestId, kind: "hands" });
    }
    return Response.json({ requestId: await submitClip(body.prompt, body.seconds), kind: "footage" });
  } catch (err) {
    const e = err instanceof FootageError ? err : new FootageError("failed", "The video request failed.");
    console.error("footage submit failed:", e.code, e.message);
    return Response.json({ error: e.code, message: e.message }, { status: STATUS[e.code] });
  }
}

/** Whether AI footage is set up, so the studio can offer it or not. Reveals nothing about the key. */
export async function GET() {
  return Response.json({ available: footageAvailable(), costPerClip: Math.round(COST_PER_SECOND * 4 * 100) / 100, costPerHands: HANDS_COST });
}
