import { z } from "zod";
import { FootageError, makeCast } from "@/lib/footage";

export const maxDuration = 60;

const Body = z.object({ description: z.string().min(3).max(500) });
const STATUS = { unavailable: 503, credits: 402, busy: 429, failed: 502 } as const;

/** Make the AI film's cast photo (paid, about $0.04). Only called on a user action. */
export async function POST(request: Request) {
  let body: z.infer<typeof Body>;
  try {
    body = Body.parse(await request.json());
  } catch {
    return Response.json({ error: "failed", message: "The cast request was not valid." }, { status: 400 });
  }
  try {
    return Response.json({ still: await makeCast(body.description) });
  } catch (err) {
    const e = err instanceof FootageError ? err : new FootageError("failed", "The cast photo could not be made.");
    console.error("cast failed:", e.code, e.message);
    return Response.json({ error: e.code, message: e.message }, { status: STATUS[e.code] });
  }
}
