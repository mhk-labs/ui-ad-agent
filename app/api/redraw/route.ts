import { z } from "zod";
import { FootageError, redrawScreen } from "@/lib/footage";

export const maxDuration = 60;

const Body = z.object({
  data: z.string().min(100).max(4_000_000),
  mediaType: z.enum(["image/jpeg", "image/png", "image/webp"]),
});
const STATUS = { unavailable: 503, credits: 402, busy: 429, failed: 502 } as const;

/** Stress test: an image model recreates a screenshot (paid, about $0.04), so QA can show what it changed. */
export async function POST(request: Request) {
  let body: z.infer<typeof Body>;
  try {
    body = Body.parse(await request.json());
  } catch {
    return Response.json({ error: "failed", message: "That image could not be read." }, { status: 400 });
  }
  try {
    return Response.json({ url: await redrawScreen(Buffer.from(body.data, "base64"), body.mediaType) });
  } catch (err) {
    const e = err instanceof FootageError ? err : new FootageError("failed", "The image model could not redraw this screen.");
    console.error("redraw failed:", e.code, e.message);
    return Response.json({ error: e.code, message: e.message }, { status: STATUS[e.code] });
  }
}
