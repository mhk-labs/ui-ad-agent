import { z } from "zod";
import { FootageError, clipStatus } from "@/lib/footage";

export const maxDuration = 30;

const Body = z.object({ requestId: z.string().regex(/^[A-Za-z0-9-]{8,80}$/), kind: z.enum(["footage", "hands"]).default("footage") });

const STATUS = { unavailable: 503, credits: 402, busy: 429, failed: 502 } as const;

/** Check a queued clip. Polling this never starts a new generation. */
export async function POST(request: Request) {
  let body: z.infer<typeof Body>;
  try {
    body = Body.parse(await request.json());
  } catch {
    return Response.json({ error: "failed", message: "The status request was not valid." }, { status: 400 });
  }
  try {
    return Response.json(await clipStatus(body.requestId, body.kind));
  } catch (err) {
    const e = err instanceof FootageError ? err : new FootageError("failed", "The video request failed.");
    console.error("footage status failed:", e.code, e.message);
    return Response.json({ error: e.code, message: e.message }, { status: STATUS[e.code] });
  }
}
