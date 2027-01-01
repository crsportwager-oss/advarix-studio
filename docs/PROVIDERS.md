# Providers: the API behind each format

The landing page lists these (from `src/lib/formats.js`). Only **Images** is connected. The others are
the planned choices, picked in January 2027 from public information. Before connecting any of them, confirm
its current pricing, its commercial-use terms and that the endpoint is still live; several changed in late 2026.

| Format | Status | Planned API | Alternatives | Avoid | You'll need |
|---|---|---|---|---|---|
| Images | **Connected** | Base44 image generation (`Core.GenerateImage`, built into the platform) | None needed yet | — | Nothing extra; it bills the app's Base44 credits. Confirm its commercial terms (OWNER_CHECKLIST) |
| Video | Coming soon | **Runway API**: strong quality, and one account also reaches other video models, which makes a later switch easier | Luma API; Google's video generation through the Gemini API (check which models are live: the Veo preview models were reported shut down in October 2026) | OpenAI's Sora API: reported discontinued on 24 September 2026 | A Runway developer account, billing and an API key |
| Voice | Coming soon | **ElevenLabs API**: leading voice quality, 70+ languages, voice cloning and dubbing | Google Cloud Text-to-Speech (largest choice of voices and languages; needs a Google Cloud project) | OpenAI's text-to-speech models: reported scheduled for shutdown on 6 January 2027 | An ElevenLabs account on a plan that allows commercial use (free tiers don't), and an API key |
| Ads | Coming soon | Made from Studio's own images, video and voice, with ad copy written by the **Claude API** (Anthropic). Sent to ad accounts through the **Meta Marketing API**, **Google Ads API** and **TikTok API for Business** | Start with one ad platform (Meta reaches Facebook and Instagram) | — | An Anthropic API key; a Meta developer app with Marketing API access; a Google Ads developer token; TikTok business onboarding (TikTok doesn't onboard personal accounts or individual developers) |

## Rules every new provider follows (Section 11)

- Only code in `src/lib/providers/` may call it, and only for a job the ledger has already reserved.
- Its price per unit goes in `src/lib/models.js`, and it gets added to `MODELS`. Only then does the landing page show the format as **Available now** (a test checks this).
- Brief failures are retried with `withRetry`. A paid call is repeated only when it clearly wasn't carried out.
- Its key is stored in Base44 Secrets and read with `secrets.get()`, never written into the code.
- **Voice cloning:** only for a person whose consent record covers voice use (Rights).

## Sources (January 2027)

- Video: [Sora, Veo and Runway compared](https://www.forasoft.com/blog/article/text-to-video-api-comparison), [Sora discontinued and Veo pricing](https://dev.to/skilaai/google-just-made-ai-video-50-cheaper-openai-killed-sora-heres-the-new-pricing-math-1ag4), [video API pricing 2026](https://apiframe.ai/blog/ai-video-api-pricing-2026), [official per-second rates](https://invideo.io/blog/ai-video-model-pricing)
- Voice: [text-to-speech APIs 2026](https://deepgram.com/learn/best-text-to-speech-apis-2026), [ElevenLabs vs Google](https://elevenlabs.io/blog/elevenlabs-vs-google-tts), [OpenAI TTS alternatives](https://elevenlabs.io/blog/openai-tts-alternatives)
- Ads: [Meta Marketing API](https://developers.facebook.com/docs/marketing-api), [TikTok API for Business](https://ads.tiktok.com/help/article/marketing-api?lang=en), [advertising APIs 2026](https://unified.to/blog/13_advertising_apis_to_integrate_with_in_2026_google_ads_meta_ads_tiktok_ads_and_unified_advertising_apis)

Most of these sources are vendor blogs or aggregators, and their prices disagree, so check each vendor's own pricing page before signing up.
