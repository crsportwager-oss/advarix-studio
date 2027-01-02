// Image style presets (Section 16). A preset adds a short style description to what the member wrote.
// The added text is shown before the price is approved and is stored with the generation, so history
// and comparisons show exactly what the model received. Pure: this list is configuration.

export const PRESET_TEXT_MAX = 200;

export const IMAGE_PRESETS = [
  {
    id: "photoreal",
    label: "Photorealistic",
    text: "Style: photorealistic, true-to-life detail and textures, natural lighting, shot on a professional camera.",
  },
  {
    id: "product_studio",
    label: "Product studio",
    text: "Style: clean studio product photo on a seamless background, soft even lighting, sharp focus on the product.",
  },
  {
    id: "lifestyle",
    label: "Lifestyle",
    text: "Style: candid lifestyle photo in a real, everyday setting, warm natural light, relaxed and authentic.",
  },
  {
    id: "fashion",
    label: "Fashion editorial",
    text: "Style: high-end fashion editorial photo, confident pose, polished styling, dramatic but flattering light.",
  },
  {
    id: "illustration",
    label: "Illustration",
    text: "Style: clean digital illustration, simple shapes, bold colours, smooth shading.",
  },
  {
    id: "concept_art",
    label: "Concept art",
    text: "Style: cinematic concept art, painterly detail, atmospheric lighting, strong composition.",
  },
];

export const PRESET_IDS = IMAGE_PRESETS.map((p) => p.id);

export const getPreset = (id) => IMAGE_PRESETS.find((p) => p.id === id) ?? null;
