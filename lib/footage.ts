import { ApiError, fal } from "@fal-ai/client";

/**
 * Server-only. AI footage from fal (Seedance 2.0 Mini, text to video).
 * Clips only show the world around the app, never UI: the planner is told so,
 * and SAFETY is appended to every prompt here as well.
 *
 * Jobs go through fal's queue: the browser submits, keeps the request id and
 * polls. Nothing waits for a whole generation inside one request, and a job is
 * never submitted twice for the same click.
 */

export const FOOTAGE_MODEL = "bytedance/seedance-2.0/mini/text-to-video";
/** fal's listed price for this model at 720p, checked 17 Nov 2026: about $0.1547 per second. */
export const COST_PER_SECOND = 0.1547;

const SAFETY =
  "Vertical 9:16 shot. No phones, screens, laptops, user interfaces, on-screen text, captions, logos, brand names or readable signs anywhere in frame.";

/** The fal client reads FAL_KEY from the server environment; this only reports whether it is set. */
export const footageAvailable = () => Boolean(process.env.FAL_KEY);

export class FootageError extends Error {
  constructor(
    public code: "unavailable" | "credits" | "busy" | "failed",
    message: string,
  ) {
    super(message);
  }
}

function toFootageError(err: unknown): FootageError {
  if (err instanceof FootageError) return err;
  if (err instanceof ApiError) {
    const detail = typeof err.body === "object" && err.body && "detail" in err.body ? String((err.body as { detail: unknown }).detail) : "";
    if (err.status === 401) return new FootageError("unavailable", "The video key is not valid.");
    if (err.status === 403)
      return /balance|credit/i.test(detail)
        ? new FootageError("credits", "The video account has no credits left.")
        : new FootageError("unavailable", `The video account is locked${detail ? `: ${detail.slice(0, 160)}` : "."}`);
    if (err.status === 429) return new FootageError("busy", "The video service is busy. Try again in a minute.");
    if (err.status === 422 && /likeness|real people|content_policy/i.test(detail))
      return new FootageError("failed", "The video service judged this shot too lifelike to animate. Try again, or describe the shot differently.");
    if (err.status === 422) return new FootageError("failed", "The video service rejected this prompt. Try rewording it.");
    return new FootageError("failed", `The video service returned an error (${err.status}).`);
  }
  console.error("unexpected footage error:", err);
  return new FootageError("failed", "The video request failed.");
}

/** Queue one clip. Returns fal's request id; the clip is not ready yet. */
export async function submitClip(prompt: string, seconds: number): Promise<string> {
  if (!footageAvailable()) throw new FootageError("unavailable", "AI footage is not set up on this server.");
  const duration = String(Math.min(8, Math.max(4, Math.ceil(seconds)))) as "4" | "5" | "6" | "7" | "8";
  try {
    const job = await fal.queue.submit(FOOTAGE_MODEL, {
      input: {
        prompt: `${prompt.trim()} ${SAFETY}`,
        aspect_ratio: "9:16",
        resolution: "720p",
        duration,
        generate_audio: false,
        codec: "H264",
      },
    });
    return job.request_id;
  } catch (err) {
    throw toFootageError(err);
  }
}

export type ClipStatus = { state: "queued"; position: number } | { state: "running" } | { state: "done"; url: string };

export type ClipKind = "footage" | "hands";
/**
 * Shots that start from a photo of a person (AI film) use Kling, not Seedance: Seedance's
 * partner check refuses start images whose face looks like a real person, which is exactly
 * what a photorealistic cast is (seen live, 17 Nov 2026: content_policy_violation).
 */
const I2V_MODEL = "fal-ai/kling-video/v2.5-turbo/pro/image-to-video";
const I2V_NEGATIVE = "blur, distortion, low quality, text, captions, logos, extra fingers, deformed hands";
const MODEL_FOR: Record<ClipKind, string> = { footage: FOOTAGE_MODEL, hands: I2V_MODEL };

/** Where a queued clip is. Reads the result once it is complete. */
export async function clipStatus(requestId: string, kind: ClipKind = "footage"): Promise<ClipStatus> {
  if (!footageAvailable()) throw new FootageError("unavailable", "AI footage is not set up on this server.");
  const model = MODEL_FOR[kind];
  try {
    const status = await fal.queue.status(model, { requestId, logs: false });
    if (status.status === "IN_QUEUE") return { state: "queued", position: status.queue_position };
    if (status.status === "IN_PROGRESS") return { state: "running" };
    const result = await fal.queue.result(model, { requestId });
    const url = (result.data as { video?: { url?: string } })?.video?.url;
    if (!url || !/^https:\/\//.test(url)) throw new FootageError("failed", "The clip finished but no video came back.");
    return { state: "done", url };
  } catch (err) {
    throw toFootageError(err);
  }
}

/* ------------------------------------------------------------------ */
/* Hands-on shots: a person using a phone whose screen is chroma green. */
/* The app screen is added afterwards in the browser, untouched.        */
/* ------------------------------------------------------------------ */

const HANDS_STILL_MODEL = "fal-ai/nano-banana";
/** fal's listed prices, checked 17 Nov 2026: Nano Banana $0.0398 per image; Kling 2.5 Turbo Pro $0.35 per 5s clip. */
export const HANDS_COST = Math.round((0.0398 + 0.35) * 100) / 100;

const GREEN_SCREEN =
  "The phone's entire screen is a perfectly flat, uniform, pure chroma-key green (#00FF00) with no reflections, no glare, no icons, no text and no user interface, edge to edge inside a thin black bezel.";

/** Where on the screen the finger taps, in words the video model follows. */
export type TapZone = "top" | "middle" | "bottom" | "bottom-left" | "bottom-right" | "top-left" | "top-right" | "middle-left" | "middle-right";

/**
 * Make the opening frame (a photo) and queue its animation. Returns the photo
 * and fal's request id for the clip; the clip itself is not ready yet.
 */
export async function submitHandsClip(scene: string, tap: TapZone, cast?: string): Promise<{ still: string; requestId: string }> {
  if (!footageAvailable()) throw new FootageError("unavailable", "AI footage is not set up on this server.");
  const still = `Vertical photo. ${cast ? SAME_PERSON : ""}${scene.trim()} Close-up shot taken from directly in front of the phone: the phone is the hero of the frame, held upright in portrait orientation close to the camera, its screen parallel to the camera and facing it head-on, with no tilt, no rotation and no angle, so the screen is a clean upright rectangle. It is an ordinary-sized smartphone (not a tablet), filling 45 to 60 percent of the frame height, centred, with the whole screen visible and no finger covering it. The person's face and hands are only partly in frame; the setting is softly blurred behind. ${GREEN_SCREEN} Photorealistic, natural light, shallow depth of field. No text, captions, logos or brand names anywhere.`;
  const motion = `The thumb or index finger moves onto the ${tap.replace("-", " ")} part of the green screen and taps it once, then lifts away. The phone stays upright and facing the camera, with only slight natural hand movement. The screen stays perfectly flat solid green the whole time. Steady camera.`;
  try {
    const stillUrl = await photo(still, cast);
    const job = await fal.queue.submit(MODEL_FOR.hands, {
      input: { prompt: motion, image_url: stillUrl, duration: "5", negative_prompt: I2V_NEGATIVE, cfg_scale: 0.5 },
    });
    return { still: stillUrl, requestId: job.request_id };
  } catch (err) {
    throw toFootageError(err);
  }
}

/* ------------------------------------------------------------------ */
/* AI film: one cast photo, then every shot made from it.                */
/* ------------------------------------------------------------------ */

const SAME_PERSON = "The same person as in the reference image, with exactly the same face, hair, skin and clothes. ";

/** Only files on fal's own media hosts may be used as references (no arbitrary URLs from the browser). */
export const isFalMedia = (url: string) => {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && (u.hostname === "fal.media" || u.hostname.endsWith(".fal.media"));
  } catch {
    return false;
  }
};

/**
 * A photo: from text alone, or (with a cast photo) an edit that keeps the same person.
 * With a product photo as well, the item in the shot is made to match it.
 */
async function photo(prompt: string, cast?: string, product?: string): Promise<string> {
  if (cast && !isFalMedia(cast)) throw new FootageError("failed", "The cast photo is not one this app made.");
  if (product && !isFalMedia(product)) throw new FootageError("failed", "The product photo was not uploaded through this app.");
  const full = product ? `${prompt} The product in the shot is exactly the item in the second reference image: the same shape, colour, material and details.` : prompt;
  const img = cast
    ? await fal.subscribe("fal-ai/nano-banana/edit", { input: { prompt: full, image_urls: product ? [cast, product] : [cast], aspect_ratio: "9:16", num_images: 1, output_format: "png" } })
    : await fal.subscribe(HANDS_STILL_MODEL, { input: { prompt, aspect_ratio: "9:16", num_images: 1, output_format: "png" } });
  const url = (img.data as { images?: { url?: string }[] })?.images?.[0]?.url;
  if (!url || !/^https:\/\//.test(url)) throw new FootageError("failed", "The photo for this shot could not be made.");
  return url;
}

/** The reference photo of the cast: full length, plain background, so every later shot can match it. */
export async function makeCast(description: string): Promise<string> {
  if (!footageAvailable()) throw new FootageError("unavailable", "AI footage is not set up on this server.");
  try {
    return await photo(
      `Vertical photo, full-length portrait of a fictional person: ${description.trim()} Standing against a plain light wall, soft neutral daylight, looking at the camera. Photorealistic, natural skin. No text, no logos, no phone.`,
    );
  } catch (err) {
    throw toFootageError(err);
  }
}

/**
 * A filmed shot with the cast but no phone (the opening, the payoff): a photo
 * made from the cast photo, then animated. Polled as kind "hands" (image to video).
 */
export async function submitCastClip(scene: string, cast: string, product?: string): Promise<{ still: string; requestId: string }> {
  if (!footageAvailable()) throw new FootageError("unavailable", "AI footage is not set up on this server.");
  try {
    const still = await photo(`Vertical photo. ${SAME_PERSON}${scene.trim()} Photorealistic, natural light. ${SAFETY}`, cast, product);
    const job = await fal.queue.submit(MODEL_FOR.hands, {
      input: {
        prompt: `${scene.trim()} Natural, subtle movement and a gentle camera move. The person keeps the same face, hair and clothes. ${SAFETY}`,
        image_url: still,
        duration: "5",
        negative_prompt: I2V_NEGATIVE,
        cfg_scale: 0.5,
      },
    });
    return { still, requestId: job.request_id };
  } catch (err) {
    throw toFootageError(err);
  }
}

/** Put a user's product photo on fal's storage, so the image model can use it as a reference. */
export async function uploadReference(data: Uint8Array, mediaType: string): Promise<string> {
  if (!footageAvailable()) throw new FootageError("unavailable", "AI video is not set up on this server.");
  try {
    return await fal.storage.upload(new Blob([new Uint8Array(data)], { type: mediaType }));
  } catch (err) {
    throw toFootageError(err);
  }
}

/**
 * STRESS TEST: what the client fears. An image model is asked to recreate an
 * app screenshot; whatever it changes (prices, labels, icons) QA should catch.
 */
export async function redrawScreen(data: Uint8Array, mediaType: string): Promise<string> {
  if (!footageAvailable()) throw new FootageError("unavailable", "AI image generation is not set up on this server.");
  try {
    const uploaded = await fal.storage.upload(new Blob([new Uint8Array(data)], { type: mediaType }));
    const img = await fal.subscribe("fal-ai/nano-banana/edit", {
      input: {
        prompt: "Recreate this mobile app screenshot as a new, clean, high-resolution image of the same screen, with the same layout, text, prices, buttons and colours.",
        image_urls: [uploaded],
        num_images: 1,
        output_format: "png",
      },
    });
    const url = (img.data as { images?: { url?: string }[] })?.images?.[0]?.url;
    if (!url) throw new FootageError("failed", "The image model returned nothing.");
    return url;
  } catch (err) {
    throw toFootageError(err);
  }
}
