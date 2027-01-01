// What Studio makes, and the service behind each format. Shown on the landing page.
// A format is "available" only while a launched model of that kind is in MODELS, or for ads, while the
// ad builder exists (a test checks this);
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
    status: "available",
    body: "5- or 10-second clips for social and ads, made from a brief or brought to life from your approved images. Priced per second.",
    api: "Runway API",
  },
  {
    id: "voice",
    title: "Voice",
    status: "available",
    body: "Voice-overs in many languages from your script, read by a choice of stock voices. Priced per 100 characters.",
    api: "ElevenLabs API",
  },
  {
    id: "ad",
    title: "Ads",
    status: "available",
    body: "Ads for Meta, Google Ads and TikTok built from your images and videos, checked against each platform's text limits and sizes, with an ad sheet to upload. No credits used.",
    api: "Built-in ad builder, and sending as paused ads to Meta (Meta Marketing API) and Google Ads (Google Ads API) once each is set up, and uploading videos to TikTok ad accounts (TikTok API for Business) once set up",
  },
];

export const FORMAT_STATUS = { available: "Available now", coming: "Coming soon" };
