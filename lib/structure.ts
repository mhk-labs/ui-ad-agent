import { z } from "zod";

/**
 * TEMPLATE STRUCTURES
 * Every ad has the brief's shape: opening -> 3-4 app steps -> reward -> end card,
 * 15 to 20 seconds. A structure fills that shape a particular way: what the
 * opening is, how many steps, what the reward shows, and the pace (which sets
 * every slot's length). The user picks a preset or defines their own; the
 * planner and the assembler follow it exactly.
 */

export const OPENINGS = ["text", "asset", "film"] as const;
export const REWARDS = ["screen", "product", "celebration", "film"] as const;
export const PACES = ["quick", "standard", "relaxed"] as const;
/** The story a template tells; it steers the planner's copy, screen choice and zooms. */
export const ANGLES = ["buy", "sell", "deal", "launch"] as const;
export const CELEBRATIONS = ["confetti", "coins", "badge"] as const;

export const StructureSchema = z.object({
  name: z.string().min(1).max(40),
  /** text: a bold line on a colour card. asset: the user's banner, photo or clip. film: AI film only. */
  opening: z.enum(OPENINGS),
  steps: z.union([z.literal(3), z.literal(4)]),
  /** screen: the app's result screen. product: the user's product photo or clip. celebration: just the moment. film: AI film only. */
  reward: z.enum(REWARDS),
  pace: z.enum(PACES),
  /** The story (a ready-made template's); a structure the user defines has none. */
  angle: z.enum(ANGLES).optional(),
  /** The reward's celebration, when the template decides it. */
  celebrate: z.enum(CELEBRATIONS).optional(),
  /** "AI picks": the planner chooses the template (stored only while choosing). */
  auto: z.boolean().optional(),
  /** Why the AI picked this template, in one sentence (shown after generating). */
  why: z.string().max(240).optional(),
});
export type Structure = z.infer<typeof StructureSchema>;

export const OPENING_TEXT: Record<Structure["opening"], string> = { text: "Bold line", asset: "Your banner or clip", film: "Filmed scene" };
export const REWARD_TEXT: Record<Structure["reward"], string> = { screen: "Result screen", product: "Your product", celebration: "Celebration only", film: "Filmed payoff" };
export const PACE_TEXT: Record<Structure["pace"], string> = { quick: "Quick (about 15s)", standard: "Standard (about 18s)", relaxed: "Relaxed (about 20s)" };

/**
 * Fixed lengths for the opening, reward and end card per pace and step count; the
 * steps share what is left of the target. Four steps get shorter ends so each step
 * still has time to be read.
 */
type Ends = { hook: number; reward: number; cta: number; target: number };
const PACE: Record<Structure["pace"], Record<3 | 4, Ends>> = {
  quick: { 3: { hook: 2, reward: 2.5, cta: 2.5, target: 15.5 }, 4: { hook: 2, reward: 2.5, cta: 2.5, target: 17 } },
  standard: { 3: { hook: 2.5, reward: 3, cta: 3, target: 17.5 }, 4: { hook: 2.5, reward: 3, cta: 3, target: 19.5 } },
  relaxed: { 3: { hook: 3, reward: 3.5, cta: 3, target: 19.5 }, 4: { hook: 2.5, reward: 3, cta: 2.5, target: 20 } },
};

/** Every slot's length for a structure, always inside 15-20 seconds. */
export function slotSeconds(s: Pick<Structure, "pace" | "steps">) {
  const p = PACE[s.pace][s.steps];
  const rest = p.target - p.hook - p.reward - p.cta;
  const step = Math.min(4.5, Math.max(2.25, Math.floor((rest / s.steps) * 4) / 4));
  return { hook: p.hook, step, reward: p.reward, cta: p.cta, total: p.hook + step * s.steps + p.reward + p.cta };
}

export type Preset = Structure & { id: string; blurb: string };

/** Ready-made structures. Each is a different ad, not just a different look. */
export const PRESETS: Preset[] = [
  {
    id: "buy",
    name: "Buy it fast",
    angle: "buy",
    opening: "text",
    steps: 3,
    reward: "screen",
    pace: "standard",
    celebrate: "confetti",
    blurb: "The buyer's story: spot something, check it, pay. Ends on the order confirmed, with confetti.",
  },
  {
    id: "sell",
    name: "Sell it fast",
    angle: "sell",
    opening: "text",
    steps: 3,
    reward: "screen",
    pace: "quick",
    celebrate: "coins",
    blurb: "The seller's story: snap it, price it, list it. Ends on the sold moment, with coins.",
  },
  {
    id: "deal",
    name: "Price drop",
    angle: "deal",
    opening: "text",
    steps: 3,
    reward: "screen",
    pace: "quick",
    celebrate: "coins",
    blurb: "Leads with the price or saving, zooms in on it, and celebrates the money saved.",
  },
  {
    id: "launch",
    name: "Product launch",
    angle: "launch",
    opening: "asset",
    steps: 3,
    reward: "product",
    pace: "standard",
    celebrate: "confetti",
    blurb: "Opens on your launch banner or clip, shows the new feature, ends on your product.",
  },
];

/** The "AI picks" choice: the planner picks one of the presets for the screens and brief. */
export const AUTO_STRUCTURE: Structure = { name: "AI picks", auto: true, opening: "text", steps: 3, reward: "screen", pace: "standard" };

/** The presets in words, for the planner when it picks the template itself. */
export function templatesBrief(): string {
  return PRESETS.map((p) => `- "${p.angle}" (${p.name}): ${p.blurb} ${structureBrief(p)}`).join("\n");
}

/**
 * The template to use when the planner could not pick one: product assets mean a
 * launch, a selling flow on the screens means the seller's story, a brief about a
 * price or discount means the deal, otherwise the buyer's story.
 */
export function guessStory(input: { hasMedia: boolean; screenText: string; brief: string }): Preset {
  const by = (angle: Preset["angle"]) => PRESETS.find((p) => p.angle === angle)!;
  if (/\b(sold|sell|selling|list item|listing|your item is live|price your)\b/i.test(input.screenText)) return by("sell");
  if (input.hasMedia) return by("launch");
  if (/(discount|% off|\bsave\b|\bdeal\b|price drop|cheaper|bargain)/i.test(input.brief)) return by("deal");
  return by("buy");
}

/** AI film films the opening and the payoff, whatever the structure says for them. */
export function forMode(s: Structure, film: boolean): Structure {
  if (film) return { ...s, opening: "film", reward: "film" };
  return { ...s, opening: s.opening === "film" ? "text" : s.opening, reward: s.reward === "film" ? "screen" : s.reward };
}

/** The structure in words, for the planner. */
/** What each story asks of the planner. Facts still come only from the brief and the screens. */
const ANGLE_BRIEF: Record<NonNullable<Structure["angle"]>, string> = {
  buy: "Story: the buyer's journey. Pick the screens a shopper moves through (browse, item, checkout) in that order, the hook speaks to buyers, and the reward is the order or purchase confirmed. rewardStyle confetti.",
  sell: "Story: the seller's journey. Pick the screens a seller moves through (photos, details and price, listing live) in that order; the hook speaks to sellers (clearing a wardrobe, earning money); the reward is the sold moment (a 'sold' notification or earnings screen), with a headline such as 'Sold!' that only states an amount if it is on the screens. If the screens show no selling flow, tell the buying story instead. rewardStyle coins.",
  deal: "Story: lead with the deal. The hook states the price or saving shown on the screens (never invent one); on each step with a price, set focusElementId to that price so the camera zooms in on it (at most two zooms); the reward celebrates the money saved. rewardStyle coins.",
  launch: "Story: announce a new feature or product update. The hook introduces what is new; the steps show the new feature in use; the reward is the user's product asset or the feature's result.",
};

export function structureBrief(s: Structure): string {
  const opening = { text: "a hook text card (bold line)", asset: "a hook built on one of the user's product update assets (set its mediaId)", film: "a filmed footage shot" }[s.opening];
  const reward = { screen: "the app's result screenshot (assetId)", product: "one of the user's product photos or clips (mediaId, assetId \"\")", celebration: "only the celebration and headline (assetId \"\", mediaId \"\")", film: "a filmed payoff" }[s.reward];
  const angle = s.angle ? ` ${ANGLE_BRIEF[s.angle]}` : "";
  return `Structure to follow exactly ("${s.name}"): opening is ${opening}; exactly ${s.steps} app steps; the reward shows ${reward}; then the cta. Scene lengths are set by code (${s.pace} pace), so set every durationSec to 3.${angle}`;
}
