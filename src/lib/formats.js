// What Studio makes, and the service behind each format. Shown on the landing page.
// A format is "available" only while a model of that kind is in MODELS (a test checks this);
// the rest say "Coming soon" and name the planned service. Keep docs/PROVIDERS.md in step.

export const FORMATS = [
  {
    id: "image",
    title: "Images",
    status: "available",
    body: "Product shots, lifestyle scenes and social posts from a brief, your reference photos and your brand's image style.",
    api: "Base44 image generation",
  },
  {
    id: "video",
    title: "Video",
    status: "coming",
    body: "Short clips for social and ads, made from a brief or brought to life from your approved images.",
    api: "Runway API (planned)",
  },
  {
    id: "voice",
    title: "Voice",
    status: "coming",
    body: "Voice-overs in many languages, with a cloned voice only where that person's consent is on record.",
    api: "ElevenLabs API (planned)",
  },
  {
    id: "ad",
    title: "Ads",
    status: "coming",
    body: "Ad sets sized for each placement, with copy in your brand voice, ready to send to your ad accounts.",
    api: "Meta Marketing API, Google Ads API and TikTok API for Business (planned)",
  },
];

export const FORMAT_STATUS = { available: "Available now", coming: "Coming soon" };
