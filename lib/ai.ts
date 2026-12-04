import { structureBrief, templatesBrief, type Structure } from "./structure";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { AdPlanSchema, type AdPlan, type ScreenTag } from "./plan";
import type { TemplateId } from "./template";
import type { UIElement } from "./template";

/**
 * Server-only. All Claude calls live here so the API key never reaches the
 * browser. Callers (the API routes) turn any thrown error into a fallback.
 */

const MODEL = "claude-opus-5-5";
// If the model declines a request, the API retries it on its default fallback model.
const BETAS = ["server-side-fallback-2026-07-01"];

let client: Anthropic | null = null;
const anthropic = () => (client ??= new Anthropic({ timeout: 50_000, maxRetries: 1 }));

export class AiError extends Error {
  constructor(
    public code: "unavailable" | "busy" | "declined" | "failed",
    message: string,
  ) {
    super(message);
  }
}

/** Map SDK errors to the few cases the UI explains differently. */
function toAiError(err: unknown): AiError {
  if (err instanceof AiError) return err;
  if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError)
    return new AiError("unavailable", "The AI key is missing or not valid.");
  if (err instanceof Anthropic.RateLimitError) return new AiError("busy", "The AI service is rate limited right now.");
  if (err instanceof Anthropic.APIConnectionError) return new AiError("failed", "Could not reach the AI service.");
  if (err instanceof Anthropic.APIError) return new AiError("failed", `The AI service returned an error (${err.status}).`);
  // The SDK throws a plain Error when no credentials are configured at all.
  if (err instanceof Error && /api[_ ]?key|auth/i.test(err.message))
    return new AiError("unavailable", "No AI key is configured on the server.");
  console.error("unexpected AI error:", err);
  return new AiError("failed", "The AI request failed.");
}

const KINDS = ["button", "price", "text", "icon", "image", "nav", "input", "other"] as const;

const TagOutput = z.object({
  screenLabel: z.string(),
  summary: z.string(),
  accentColor: z.string(),
  elements: z.array(
    z.object({
      kind: z.enum(KINDS),
      label: z.string(),
      text: z.string(),
      x: z.number(),
      y: z.number(),
      w: z.number(),
      h: z.number(),
      primaryAction: z.boolean(),
    }),
  ),
});

const TAG_SYSTEM = `You label mobile app screenshots for a tool that builds video ads from real app UI.
The tool animates a camera zoom and a finger tap over the untouched screenshot, so it needs to know where the important elements are.

Return:
- screenLabel: a 2-4 word name for the screen, such as "Home feed" or "Checkout".
- summary: one sentence on what the user sees and can do here.
- accentColor: the app's main brand or accent colour as a #RRGGBB hex, taken from its primary button or highlights.
- elements: the 4 to 12 elements that matter most for an ad: primary and secondary buttons, prices, key headings, product images, inputs, navigation. Skip the status bar and decorative details.

For each element:
- x, y, w, h: a tight bounding box in pixels of the image you were given, with x and y the top-left corner and the origin at the top-left of the image.
- text: the visible text exactly as written, character for character, including currency symbols. Use "" if it has no text.
- label: a short plain name, such as "Buy now button" or "Item price".
- primaryAction: true for the single element a user would tap to move forward from this screen, false for all others.`;

export async function tagScreenshot(input: {
  data: string;
  mediaType: "image/jpeg" | "image/png" | "image/webp";
  width: number;
  height: number;
}): Promise<ScreenTag> {
  try {
    const res = await anthropic().beta.messages.parse({
      model: MODEL,
      max_tokens: 8000,
      betas: BETAS,
      fallbacks: "default",
      system: TAG_SYSTEM,
      output_config: { effort: "low", format: betaZodOutputFormat(TagOutput) },
      messages: [
        {
          role: "user",
          content: [
            { type: "image", source: { type: "base64", media_type: input.mediaType, data: input.data } },
            { type: "text", text: `This screenshot is ${input.width} x ${input.height} pixels. Label it.` },
          ],
        },
      ],
    });
    if (res.stop_reason === "refusal") throw new AiError("declined", "The AI declined to read this screenshot.");
    const out = res.parsed_output;
    if (!out) throw new AiError("failed", "The AI reply could not be read.");

    const unit = (v: number) => Math.min(1, Math.max(0, v));
    const round3 = (v: number) => Math.round(v * 1000) / 1000;
    const elements: UIElement[] = [];
    let primaryElementId: string | undefined;
    for (const el of out.elements.slice(0, 16)) {
      const x = round3(unit(el.x / input.width));
      const y = round3(unit(el.y / input.height));
      const w = round3(Math.min(unit(el.w / input.width), 1 - x));
      const h = round3(Math.min(unit(el.h / input.height), 1 - y));
      if (w < 0.01 || h < 0.005) continue;
      const id = `e${elements.length + 1}`;
      elements.push({ id, kind: el.kind, label: el.label.slice(0, 60), ...(el.text ? { text: el.text.slice(0, 120) } : {}), box: { x, y, w, h } });
      if (el.primaryAction && !primaryElementId) primaryElementId = id;
    }

    return {
      label: out.screenLabel.slice(0, 40),
      summary: out.summary.slice(0, 240),
      ...(/^#[0-9a-f]{6}$/i.test(out.accentColor) ? { accentColor: out.accentColor.toUpperCase() } : {}),
      ...(primaryElementId ? { primaryElementId } : {}),
      elements,
    };
  } catch (err) {
    throw toAiError(err);
  }
}

const PLAN_SYSTEM = `You plan short playable-style video ads for mobile apps. The app's real screenshots are never altered: code places them, untouched, in every shot that shows the app. You fill a fixed structure: what the on-screen copy says, which screenshots the steps show and in what order, which tagged element the camera zooms to and the finger taps, and, in the AI film template, what each filmed shot shows.

Every ad has exactly this shape, 15 to 20 seconds in total, as a list of shots in this order:
1. One opening shot:
   - hook (Studio templates): a bold opening line on a colour card that stops the scroll. headline up to 45 characters, subline up to 60 or "".
   - footage (AI film only): a filmed opening shot with the hook line as its caption (headline, up to 40 characters). It must have a footagePrompt.
2. Three or four step shots: one app screenshot each, with a caption above it (headline, up to 40 characters). Set assetId, and optionally focusElementId and tapElementId.
3. One reward shot: the payoff moment (order confirmed, item sold, goal reached) with a celebration. headline up to 24 characters. assetId is the screenshot that shows the outcome, or "".
4. One cta shot: the end card. headline up to 40, buttonLabel up to 18, subline up to 45 or "".
Never add other shots. Fields a shot type does not use are "". rewardStyle only matters for the reward: "confetti" for a purchase or success, "coins" for earning or saving money, "badge" for a calm confirmation.

Templates (you are told which one to use; "auto" means choose walkthrough or custom, never aifilm):
- walkthrough (Studio): a hook text card, each step's screenshot in a phone on a clean background. No AI video: cast, every footagePrompt and every handsPrompt are "".
- custom (Studio): the same, with the choices left to you: 3 or 4 steps, the camera on each step, and durationSec for every shot (opening 2 to 4, steps 2 to 4.5, reward and cta 2.5 to 4) adding up to 15 to 20 seconds. No AI video: cast, footagePrompt and handsPrompt are "".
- aifilm: the whole ad is filmed with ONE person, as a short story. Write:
  - cast: who they are, so every shot shows the same person: age, look, hair, skin, a distinctive outfit and accessories, chosen to fit the brief's audience. One or two sentences. A fictional person, never a celebrity or real individual.
  - the opening as a footage shot: footagePrompt is what they do in the scene that sets up the story (for example spotting something they want). No phone in this shot.
  - every step: handsPrompt is where they are and what they are doing as they use the app in that step (a different place or moment per step makes the story move, for example on the bus, in a cafe, at home). The shot is always a close-up of the phone in their hand; do not describe the phone, screen, app, text or logos, the code adds the real screen. footagePrompt is "".
  - the reward: footagePrompt is the payoff moment in their life (for example opening the parcel and trying the jacket on). No phone in this shot. assetId is "".
  - the cta: footagePrompt "".
  Do not repeat the cast description inside each shot; refer to "they" or "she"/"he" as fits the cast.
For walkthrough and aifilm, durationSec is ignored; set it to 3.

Choosing steps:
- Order steps as a user would move through the app, which may differ from upload order.
- If there are fewer than 3 screenshots, reuse a screenshot for more than one step and aim each step at a different element.
- tapElementId: the element the user taps to move on, usually a button, or "" if nothing fits. In aifilm the filmed finger aims for it.
- focusElementId: an element worth a close-up, such as a price, a key heading or the product, or "" for a plain full-screen view. Only use element ids listed for that same screenshot.
- For the reward in the Studio templates, prefer a screenshot that shows the outcome and is not already used by a step.
- camera (Studio steps only; "auto" otherwise): vary it so the ad does not zoom on every step. "still" shows the whole screen, good for simple screens. "push" zooms in on focusElementId, good for a price or a key button. "pull" starts close on focusElementId and pulls back to the whole screen, good for opening on a product. Use push or pull at most twice in one ad, and never the same camera on two steps in a row.

Writing filmed shots (aifilm only):
- One continuous vertical (9:16) moment per shot: action, setting, light, camera. One or two sentences.
- Never show screens, laptops, apps, user interfaces, text, logos, brand names or shop signs, except the phone in step shots, whose screen the code fills; prefer settings without visible lettering.
- Settings and situations that fit the audience in the brief.

Writing copy:
- Follow the brief for audience, tone and message. If the brief is empty, infer a sensible message from the screens.
- Short, concrete, benefit-led. Write in the language of the brief.
- Only state facts that appear in the brief or on the screens. Never invent prices, discounts, ratings, statistics or claims such as "free".
- Do not use em dashes or en dashes.

Product update assets (optional): the user may add a few images or short clips about the product or a new feature, such as a launch banner, a product photo or a brand clip. You see each one with its id. They are not app screens and are never steps. Use the ones that help the story, each at most once, through mediaId:
- Studio templates: on the hook, a banner, a clip or a striking photo that sets up the message (write the hook headline to go with it; if a banner already says something, do not repeat its words). On the reward, a product photo or clip as the payoff moment (then assetId is ""): when the user gives a product photo, use it there unless the brief points elsewhere, and the outcome screenshot (order confirmed, item sold) can be the last step instead. Leave mediaId "" on steps and the cta.
- aifilm: mediaId on the opening footage shot or the reward is a product PHOTO the filmed item must match (for example the jacket she unboxes); describe that item plainly in the footagePrompt. Never a banner or clip there.
- If no assets are given, or none fits, every mediaId is "".

story is the template story the plan follows ("buy", "sell", "deal" or "launch"), and storyWhy is one short sentence a marketer would understand saying why it fits (what on the screens or in the brief made you choose it), or "" if the story was given to you.

Return the template you used. brandName is the app's name as given, or as seen on the screens. adName is a short internal title for this ad. motion is "snappy" unless the brief asks for something calm or playful ("calm", "bouncy").`;

/** One short sentence, without dashes, for the "why this template" line. */
const cleanWhy = (t: string) => t.replace(/\s*[—–]\s*/g, ", ").replace(/\s+/g, " ").trim().slice(0, 220);

export type PlanScreen = {
  id: string;
  label: string;
  summary: string;
  elements: { id: string; kind: string; label: string; text?: string }[];
};

const REVISE_NOTE = `This is a revision of an existing ad, not a new one. You are given the current plan and what the user wants changed.
Apply the requested change and nothing else, keeping the fixed structure. Every part of the plan the request does not touch must come back exactly as it is: the same shots in the same order, the same copy, the same focusElementId and tapElementId, the same footagePrompt text, the same reward and motion. The user may have adjusted those by hand, and changing a footagePrompt means paying to generate a new clip.
If the request cannot be met from the brief and the screens (for example it asks for a claim that appears nowhere), make the closest change that stays truthful.`;

export async function planAd(input: {
  brief: string;
  appName: string;
  screens: PlanScreen[];
  /** A template id, or "auto" to let the planner choose. */
  template: TemplateId | "auto";
  /** False when no video key is set up: then only the walkthrough template is offered. */
  footageAvailable: boolean;
  /** The template structure the user chose; the plan must follow it. */
  structure?: Structure;
  /** "AI picks": choose the template story yourself (one of the presets). */
  pickStory?: boolean;
  /** Optional product update assets, each with a small JPEG thumbnail to look at. */
  media?: { id: string; kind: "image" | "video"; label: string; width: number; height: number; durationSec?: number; thumb?: string }[];
  revise?: { request: string; current: AdPlan };
}): Promise<AdPlan> {
  // AI film needs AI video; without a video key it becomes a walkthrough.
  const template = !input.footageAvailable && input.template === "aifilm" ? "walkthrough" : input.template;
  const media = input.media ?? [];
  // Each product asset: a line saying what it is, then the picture itself.
  const mediaBlocks = media.flatMap((m) => [
    {
      type: "text" as const,
      text: `Product update asset ${m.id}: ${m.kind}${m.kind === "video" ? ` (${m.durationSec ?? "?"}s, middle frame shown)` : ""}, ${m.width} x ${m.height}, file "${m.label}".`,
    },
    ...(m.thumb ? [{ type: "image" as const, source: { type: "base64" as const, media_type: "image/jpeg" as const, data: m.thumb } }] : []),
  ]);
  try {
    const res = await anthropic().beta.messages.parse({
      model: MODEL,
      max_tokens: 8000,
      betas: BETAS,
      fallbacks: "default",
      system: PLAN_SYSTEM,
      output_config: { effort: "medium", format: betaZodOutputFormat(AdPlanSchema) },
      messages: [
        {
          role: "user",
          content: [
            ...mediaBlocks,
            {
              type: "text" as const,
              text: [
                `App name: ${input.appName || "(not given)"}`,
            `Campaign brief:\n${input.brief || "(empty)"}`,
            `Screenshots, in upload order:\n${JSON.stringify(input.screens, null, 1)}`,
            `Template: ${template}${input.footageAvailable ? "" : ' (AI video is not available: do not choose aifilm)'}`,
            ...(input.structure ? [structureBrief(input.structure)] : []),
            ...(input.pickStory
              ? [
                  `Pick the template yourself: the one that best fits these screens, the brief and any product assets, then follow its structure exactly and set story to its id and storyWhy to one short sentence on why.\n${templatesBrief()}`,
                  ...(media.length
                    ? ["The user added product update assets, so they must appear whichever template you pick: if its opening is a bold line, open on one of the assets instead (set mediaId on the hook) and write the hook to go with it."]
                    : []),
                ]
              : []),
            ...(input.revise
              ? [REVISE_NOTE, `Current plan:\n${JSON.stringify(input.revise.current, null, 1)}`, `Requested change:\n${input.revise.request}`, "Return the revised plan."]
              : ["Plan the ad."]),
                `Product update assets: ${media.length ? media.map((m) => m.id).join(", ") + " (shown above)" : "none"}.`,
              ].join("\n\n"),
            },
          ],
        },
      ],
    });
    if (res.stop_reason === "refusal") throw new AiError("declined", "The AI declined to plan this ad.");
    const plan = res.parsed_output;
    if (!plan) throw new AiError("failed", "The AI reply could not be read.");

    const ids = new Set(input.screens.map((s) => s.id));
    const usable = plan.shots.filter((s) => s.type !== "step" || ids.has(s.assetId));
    const steps = usable.filter((s) => s.type === "step").length;
    if (steps < 3) throw new AiError("failed", "The AI plan had too few usable app steps.");
    // A requested template wins over what the model reports; footage is stripped when it is not allowed.
    let chosen = template === "auto" ? plan.template : template;
    // "auto" is a Studio choice; AI film is only ever chosen explicitly.
    if (chosen === "aifilm" && (template === "auto" || !input.footageAvailable)) chosen = "walkthrough";
    const noFootage = chosen !== "aifilm";
    const mediaIds = new Set(media.map((m) => m.id));
    const photoIds = new Set(media.filter((m) => m.kind === "image").map((m) => m.id));
    // mediaId only where it can be used: hook or reward in Studio, a photo on the opening or reward in AI film.
    const mediaOk = (s: (typeof plan.shots)[number]) =>
      noFootage ? (s.type === "hook" || s.type === "reward") && mediaIds.has(s.mediaId) : (s.type === "footage" || s.type === "reward") && photoIds.has(s.mediaId);
    return {
      ...plan,
      template: chosen,
      shots: usable
        .filter((s) => !(noFootage && s.type === "footage"))
        .map((s) => (noFootage ? { ...s, footagePrompt: "" } : s))
        .map((s) => (noFootage ? { ...s, handsPrompt: "" } : s))
        .map((s) => (mediaOk(s) ? s : { ...s, mediaId: "" })),
      cast: noFootage ? "" : plan.cast,
      // A template the user chose wins over whatever story the model reports.
      story: !input.pickStory && input.structure?.angle ? input.structure.angle : plan.story,
      storyWhy: input.pickStory ? cleanWhy(plan.storyWhy) : "",
    };
  } catch (err) {
    throw toAiError(err);
  }
}

const ReadOutput = z.object({ reads: z.array(z.object({ id: z.string(), text: z.string() })) });

const READ_SYSTEM = `You transcribe text from an image of a phone screen, for a quality check that compares it against a reference.
You are given regions as pixel boxes (x and y are the top-left corner, origin at the top-left of the image).
For each region, return the text visible inside it exactly as it appears: every character, digit, currency symbol and punctuation mark, in the same case.
Read what is actually in the pixels. Do not correct, complete or guess: if a price looks unusual, transcribe it as shown.
If a region has no legible text, return "" for it. Return one entry per region id.`;

/** Read the text inside given regions of a rendered frame. Used by fidelity QA; it is not told what to expect. */
export async function readRegions(input: {
  data: string;
  mediaType: "image/jpeg" | "image/png" | "image/webp";
  width: number;
  height: number;
  regions: { id: string; x: number; y: number; w: number; h: number }[];
}): Promise<{ id: string; text: string }[]> {
  try {
    const res = await anthropic().beta.messages.parse({
      model: MODEL,
      max_tokens: 6000,
      betas: BETAS,
      fallbacks: "default",
      system: READ_SYSTEM,
      output_config: { effort: "low", format: betaZodOutputFormat(ReadOutput) },
      messages: [
        {
          role: "user",
          content: [
            { type: "image", source: { type: "base64", media_type: input.mediaType, data: input.data } },
            { type: "text", text: `The image is ${input.width} x ${input.height} pixels. Regions:\n${JSON.stringify(input.regions)}` },
          ],
        },
      ],
    });
    if (res.stop_reason === "refusal") throw new AiError("declined", "The AI declined to read this frame.");
    if (!res.parsed_output) throw new AiError("failed", "The AI reply could not be read.");
    const ids = new Set(input.regions.map((r) => r.id));
    return res.parsed_output.reads.filter((r) => ids.has(r.id)).map((r) => ({ id: r.id, text: r.text.slice(0, 200) }));
  } catch (err) {
    throw toAiError(err);
  }
}

const SuggestOutput = z.object({
  options: z.array(z.object({ headline: z.string(), subline: z.string(), buttonLabel: z.string() })),
});

const SUGGEST_SYSTEM = `You write the on-screen copy for one moment of a short playable-style video ad for a mobile app. The rest of the ad is already written and is not yours to change.

You are given the campaign brief, the copy of every scene for context, and the one scene to rewrite. Return exactly three alternatives for that scene. Make them clearly different from each other and from the current copy: vary the angle (benefit, curiosity, urgency, plain description), not just a word or two. They must still fit the scene's place in the ad and read naturally next to the scenes around it.

What each scene type needs:
- hook: headline up to 45 characters, plus subline up to 60 or "".
- footage: headline is a short caption over an AI video clip, up to 40 characters. subline is "".
- step: headline is the caption shown above the phone, up to 40 characters, and should match what that screen shows. subline is "".
- reward: headline up to 24 characters, the payoff moment. subline is "".
- cta: headline up to 40 characters, buttonLabel up to 18, subline up to 45 or "".
buttonLabel is "" for every type except cta.

Follow the brief for audience and tone, and write in its language. If the user gives a direction, all three options follow it.
Only state facts that appear in the brief or on the screens. Never invent prices, discounts, ratings, statistics or claims such as "free".
Do not use em dashes or en dashes.`;

export type SuggestInput = {
  brief: string;
  appName: string;
  direction: string;
  scene: { type: "hook" | "footage" | "step" | "reward" | "cta"; headline: string; subline: string; buttonLabel: string };
  /** What the screenshot in this scene shows, for step and reward scenes. */
  screen?: { label: string; texts: string[] };
  /** Every scene's copy in order, for context. */
  ad: { type: string; copy: string; current: boolean }[];
};

/** Three alternative lines for one scene. The model sees the rest of the ad but returns only this scene's copy. */
export async function suggestCopy(input: SuggestInput): Promise<{ headline: string; subline: string; buttonLabel: string }[]> {
  try {
    const res = await anthropic().beta.messages.parse({
      model: MODEL,
      max_tokens: 4000,
      betas: BETAS,
      fallbacks: "default",
      system: SUGGEST_SYSTEM,
      output_config: { effort: "low", format: betaZodOutputFormat(SuggestOutput) },
      messages: [
        {
          role: "user",
          content: [
            `App name: ${input.appName || "(not given)"}`,
            `Campaign brief:\n${input.brief || "(empty)"}`,
            `The ad so far:\n${input.ad.map((a, i) => `${i + 1}. ${a.type}: ${a.copy}${a.current ? "   <- rewrite this scene" : ""}`).join("\n")}`,
            `Scene to rewrite (${input.scene.type}):\n${JSON.stringify(input.scene)}`,
            ...(input.screen ? [`This scene shows the screen "${input.screen.label}". Text visible on it: ${JSON.stringify(input.screen.texts)}`] : []),
            ...(input.direction ? [`Direction from the user: ${input.direction}`] : []),
            "Return three alternatives.",
          ].join("\n\n"),
        },
      ],
    });
    if (res.stop_reason === "refusal") throw new AiError("declined", "The AI declined to write alternatives.");
    const options = res.parsed_output?.options.filter((o) => o.headline.trim()).slice(0, 3);
    if (!options?.length) throw new AiError("failed", "The AI returned no usable alternatives.");
    return options;
  } catch (err) {
    throw toAiError(err);
  }
}
