import { z } from "zod";
import { AiError, tagScreenshot } from "@/lib/ai";

export const maxDuration = 60;

// The browser downsizes screenshots before sending, so anything larger is not from our UI.
const MAX_BASE64 = 4_000_000;

const Body = z.object({
  data: z.string().min(100).max(MAX_BASE64),
  mediaType: z.enum(["image/jpeg", "image/png", "image/webp"]),
  width: z.number().int().min(50).max(4000),
  height: z.number().int().min(50).max(4000),
});

const STATUS = { unavailable: 503, busy: 429, declined: 422, failed: 502 } as const;

export async function POST(request: Request) {
  let body: z.infer<typeof Body>;
  try {
    body = Body.parse(await request.json());
  } catch {
    return Response.json({ error: "failed", message: "That image could not be read." }, { status: 400 });
  }
  try {
    return Response.json({ tag: await tagScreenshot(body) });
  } catch (err) {
    if (!(err instanceof AiError)) console.error("unexpected route error:", err);
    const e = err instanceof AiError ? err : new AiError("failed", "The AI request failed.");
    console.error("tag failed:", e.code, e.message);
    return Response.json({ error: e.code, message: e.message }, { status: STATUS[e.code] });
  }
}
