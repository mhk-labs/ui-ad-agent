import { z } from "zod";
import { AiError, planAd } from "@/lib/ai";
import { footageAvailable } from "@/lib/footage";
import { AdPlanSchema } from "@/lib/plan";
import { StructureSchema } from "@/lib/structure";
import { TEMPLATE_IDS } from "@/lib/template";

export const maxDuration = 60;

const Body = z.object({
  brief: z.string().max(2000),
  appName: z.string().max(60),
  screens: z
    .array(
      z.object({
        id: z.string().max(20),
        label: z.string().max(80),
        summary: z.string().max(300),
        elements: z
          .array(z.object({ id: z.string().max(20), kind: z.string().max(20), label: z.string().max(80), text: z.string().max(160).optional() }))
          .max(20),
      }),
    )
    .min(1)
    .max(8),
  template: z.enum([...TEMPLATE_IDS, "auto"]).default("auto"),
  // The template structure chosen or defined by the user (opening, steps, reward, pace).
  structure: StructureSchema.optional(),
  // "AI picks": the planner chooses the template story itself.
  pickStory: z.boolean().optional(),
  // Optional product update assets: what they are, plus a small JPEG to look at.
  media: z
    .array(
      z.object({
        id: z.string().max(20),
        kind: z.enum(["image", "video"]),
        label: z.string().max(120),
        width: z.number().positive(),
        height: z.number().positive(),
        durationSec: z.number().positive().optional(),
        thumb: z.string().max(400_000).optional(),
      }),
    )
    .max(4)
    .default([]),
  // Present when revising an existing ad instead of planning a new one.
  revise: z.object({ request: z.string().min(1).max(500), current: AdPlanSchema }).optional(),
});

const STATUS = { unavailable: 503, busy: 429, declined: 422, failed: 502 } as const;

export async function POST(request: Request) {
  let body: z.infer<typeof Body>;
  try {
    body = Body.parse(await request.json());
  } catch {
    return Response.json({ error: "failed", message: "The planning request was not valid." }, { status: 400 });
  }
  try {
    return Response.json({ plan: await planAd({ ...body, footageAvailable: footageAvailable() }) });
  } catch (err) {
    if (!(err instanceof AiError)) console.error("unexpected route error:", err);
    const e = err instanceof AiError ? err : new AiError("failed", "The AI request failed.");
    console.error("plan failed:", e.code, e.message);
    return Response.json({ error: e.code, message: e.message }, { status: STATUS[e.code] });
  }
}
