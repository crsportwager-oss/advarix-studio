// Brand style for image generation (Section 31): what a brand kit adds to the description sent to the
// image model, shown to the member before they approve. Pure.

export const IMAGE_STYLE_MAX = 500;
const HEX = /^#[0-9a-f]{6}$/i;

/** The text added for this brand, or "" if the kit has no image style or colours. */
export function brandStyleText(brand) {
  if (!brand) return "";
  const style = String(brand.image_style ?? "").replace(/\s+/g, " ").trim().slice(0, IMAGE_STYLE_MAX);
  const colours = [...new Set((brand.colours ?? []).filter((c) => HEX.test(c)).map((c) => c.toUpperCase()))].slice(0, 6);
  const parts = [];
  if (style) parts.push(`Brand style: ${style.replace(/[.\s]+$/, "")}.`);
  if (colours.length) parts.push(`Use the brand colour palette ${colours.join(", ")}.`);
  return parts.join(" ");
}

/** The full description the model receives: the member's text, then each added part (preset, brand style). */
export const composePrompt = (prompt, ...added) => [String(prompt ?? "").trim(), ...added].filter(Boolean).join("\n\n");
