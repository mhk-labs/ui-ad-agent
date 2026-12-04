import { z } from "zod";
import { AiError, suggestCopy } from "@/lib/ai";

export const maxDuration = 60;

const Body = z.object({
  brief: z.string().max(2000),
  appName: z.string().max(60),
  direction: z.string().max(200),
  scene: z.object({
    type: z.enum(["hook", "footage", "step", "reward", "cta"]),
    headline: z.string().max(100),
    subline: z.string().max(120),
    buttonLabel: z.string().max(40),
  }),
  screen: z.object({ label: z.string().max(80), texts: z.array(z.string().max(160)).max(20) }).optional(),
  ad: z.array(z.object({ type: z.string().max(10), copy: z.string().max(300), current: z.boolean() })).max(10),
});

const STATUS = { unavailable: 503, busy: 429, declined: 422, failed: 502 } as const;

export async function POST(request: Request) {
  let body: z.infer<typeof Body>;
  try {
    body = Body.parse(await request.json());
  } catch {
    return Response.json({ error: "failed", message: "The request was not valid." }, { status: 400 });
  }
  try {
    return Response.json({ options: await suggestCopy(body) });
  } catch (err) {
    if (!(err instanceof AiError)) console.error("unexpected route error:", err);
    const e = err instanceof AiError ? err : new AiError("failed", "The AI request failed.");
    console.error("suggest failed:", e.code, e.message);
    return Response.json({ error: e.code, message: e.message }, { status: STATUS[e.code] });
  }
}
