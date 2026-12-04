import { z } from "zod";
import { AiError, readRegions } from "@/lib/ai";

export const maxDuration = 60;

const Body = z.object({
  data: z.string().min(100).max(4_000_000),
  mediaType: z.enum(["image/jpeg", "image/png", "image/webp"]),
  width: z.number().int().min(20).max(4000),
  height: z.number().int().min(20).max(4000),
  regions: z
    .array(z.object({ id: z.string().max(20), x: z.number(), y: z.number(), w: z.number(), h: z.number() }))
    .min(1)
    .max(20),
});

const STATUS = { unavailable: 503, busy: 429, declined: 422, failed: 502 } as const;

export async function POST(request: Request) {
  let body: z.infer<typeof Body>;
  try {
    body = Body.parse(await request.json());
  } catch {
    return Response.json({ error: "failed", message: "The text check request was not valid." }, { status: 400 });
  }
  try {
    return Response.json({ reads: await readRegions(body) });
  } catch (err) {
    if (!(err instanceof AiError)) console.error("unexpected route error:", err);
    const e = err instanceof AiError ? err : new AiError("failed", "The AI request failed.");
    console.error("qa-text failed:", e.code, e.message);
    return Response.json({ error: e.code, message: e.message }, { status: STATUS[e.code] });
  }
}
