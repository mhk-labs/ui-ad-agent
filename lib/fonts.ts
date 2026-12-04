/**
 * Typefaces for the text the ad adds (opening line, captions, reward badge, end card).
 * The app's own UI is in the screenshots and is never re-typeset. Google fonts are
 * self-hosted by next/font in app/layout.tsx and exposed as CSS variables, so the
 * preview, the MP4 export and QA all draw with the same font.
 */
export const FONT_IDS = ["helvetica", "inter", "poppins", "montserrat", "grotesk", "playfair"] as const;
export type FontId = (typeof FONT_IDS)[number];

const FALLBACK = "Helvetica Neue, Helvetica, Arial, sans-serif";

export const FONTS: Record<FontId, { label: string; stack: string }> = {
  helvetica: { label: "Helvetica (default)", stack: FALLBACK },
  inter: { label: "Inter", stack: `var(--font-inter), ${FALLBACK}` },
  poppins: { label: "Poppins", stack: `var(--font-poppins), ${FALLBACK}` },
  montserrat: { label: "Montserrat", stack: `var(--font-montserrat), ${FALLBACK}` },
  grotesk: { label: "Space Grotesk", stack: `var(--font-grotesk), ${FALLBACK}` },
  playfair: { label: "Playfair Display (serif)", stack: `var(--font-playfair), Georgia, "Times New Roman", serif` },
};

export const fontStack = (id?: FontId) => FONTS[id ?? "helvetica"].stack;

/** Text size presets: a multiplier on every size the ad's own text uses. */
export const TEXT_SIZES = [
  { label: "Smaller", scale: 0.88 },
  { label: "Normal", scale: 1 },
  { label: "Larger", scale: 1.12 },
] as const;

/** Outline presets for the ad's own text (stroke width in video pixels; half of it shows, behind the letters). */
export const OUTLINES = [
  { label: "None", width: 0 },
  { label: "Thin", width: 6 },
  { label: "Thick", width: 12 },
] as const;

/** Style for an outline drawn behind the letters, or nothing. The MP4 renderer draws it the same way. */
export const outlineStyle = (brand: { outline?: { width: number; color: string } }) =>
  brand.outline && brand.outline.width > 0 ? { WebkitTextStroke: `${brand.outline.width}px ${brand.outline.color}`, paintOrder: "stroke fill" as const } : {};

/** A font size scaled by the brand's text size. */
export const textSize = (brand: { textScale?: number }, px: number) => Math.round(px * (brand.textScale ?? 1));

/** The real family names behind a font id (canvas text cannot read CSS variables). Browser only. */
export function resolvedFamily(id?: FontId): string {
  if (typeof document === "undefined") return FALLBACK;
  const probe = document.createElement("span");
  probe.style.fontFamily = fontStack(id);
  document.body.appendChild(probe);
  const family = getComputedStyle(probe).fontFamily;
  probe.remove();
  return family || FALLBACK;
}

/**
 * Make sure the chosen font's files are loaded before frames are drawn for export
 * or QA, so a rendered frame never falls back to another font. Browser only.
 */
export async function ensureFont(id?: FontId) {
  if (typeof document === "undefined" || !id || id === "helvetica") return;
  const family = resolvedFamily(id);
  await Promise.all(["400", "600", "700", "800", "900"].map((w) => document.fonts.load(`${w} 64px ${family}`).catch(() => [])));
}
