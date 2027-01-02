# Providers: the API behind each format

The landing page lists these (from `src/lib/formats.js`). Only **Images** is connected. The others are
the planned choices, picked in January 2027 from public information. Before connecting any of them, confirm
its current pricing, its commercial-use terms and that the endpoint is still live; several changed in late 2026.

| Format | Status | Planned API | Alternatives | Avoid | You'll need |
|---|---|---|---|---|---|
| Images | **Connected** | Base44 image generation (`Core.GenerateImage`, built into the platform) | None needed yet | — | Nothing extra; it bills the app's Base44 credits. Confirm its commercial terms (OWNER_CHECKLIST) |
| Video | **Connected (2027-01-01)** | **Runway API**: strong quality, and one account also reaches other video models, which makes a later switch easier | Luma API; Google's video generation through the Gemini API (check which models are live: the Veo preview models were reported shut down in October 2026) | OpenAI's Sora API: reported discontinued on 24 September 2026 | A Runway developer account, billing and an API key |
| Voice | **Connected (2027-01-01)** | **ElevenLabs API**: leading voice quality, 70+ languages, voice cloning and dubbing | Google Cloud Text-to-Speech (largest choice of voices and languages; needs a Google Cloud project) | OpenAI's text-to-speech models: reported scheduled for shutdown on 6 January 2027 | An ElevenLabs account on a plan that allows commercial use (free tiers don't), and an API key |
| Music | **Built (2027-01-02), needs confirmed terms, a price and a live test** | **ElevenLabs API** (Eleven Music, `POST /v1/music`), using the same key as voice. Its terms describe the music as cleared for commercial use on paid plans | — | Providers whose terms don't clearly allow commercial use of outputs | A paid ElevenLabs plan whose Music Commercial Rights allow your uses; confirm them in Admin › Music terms, then set a price for `elevenlabs.music` |
| Identity checks | **Built (2027-01-02), needs a price and a live test** | Base44 AI gateway (TanStack AI, model "automatic", image input) | A named vision model on the same gateway | — | Nothing extra; it bills the app's Base44 AI credits. Set a price for `base44.identity-check` |
| Scripts | **Built (2027-01-02), needs a price** | Base44 AI gateway (TanStack AI, model "automatic"), built into the platform | A named model on the same gateway (costs more credits) | — | Nothing extra; it bills the app's Base44 AI credits. Set a price for `base44.script` |
| Ads | **Ad builder available**; sending to Meta and Google Ads and uploading to TikTok built, each waiting for its account | The ad builder (Ads tab) checks ads against each platform's rules and gives an ad sheet per platform, with no provider and no credits. Later: made from Studio's own images, video and voice, with ad copy written by the **Claude API** (Anthropic). Sent to ad accounts through the **Meta Marketing API**, **Google Ads API** and **TikTok API for Business** | Start with one ad platform (Meta reaches Facebook and Instagram) | — | An Anthropic API key; a Meta developer app with Marketing API access; a Google Ads developer token; TikTok business onboarding (TikTok doesn't onboard personal accounts or individual developers) |

## Switching on script writing (Base44 AI gateway)

Built and tested against a stand-in for the gateway, with no paid calls. It needs no key: the gateway bills the app's Base44 AI credits. To switch it on:

1. Find what one script job costs in Base44 AI credits (Base44's AI usage page), and what those credits cost you.
2. Set its price per minute of script in Admin › Model prices (or `npm run set-price -- --model base44.script --unit script_minute --credits <n> --direct-cost-usd <cost per minute> --lowest-credit-price-usd <cheapest credit price>` on the ledger host). One job is one model call; a minute of script is about 150 spoken words plus directions.
3. Write one short test script (15 or 30 seconds) in any project's Scripts tab, then revise it once with a line locked. If the reply can't be read, check the model's output in the job's error and the prompt in `buildScriptPrompt` (`src/lib/script-rules.js`).
4. Set `launched: true` on the script model in `src/lib/models.js`. Until then it doesn't count towards Setup status.

How it works: the member's notes (or the project brief), audience, tone, length and language, with the brand kit's voice rules, banned words and disclaimers, go to the gateway with a request for JSON scenes and lines. The reply is checked and cleaned on the server (unknown kinds, empty lines, duplicate ids, length caps) and read by the safety check before it's saved. Locked lines are sent marked as locked and are put back exactly if the reply changes them. Nothing from the ad platforms is ever sent (test: `aiDataBoundary.test.ts`).

## Switching on identity checks (Base44 AI gateway)

Characters (Section 23) can't be used until identity checks have a price, because every image made with a character is checked. Built and tested against a stand-in for the gateway, with no paid calls; **not yet confirmed that the gateway's automatic model reads images**. To switch it on:

1. Find what one check costs in Base44 AI credits: one call with up to 4 reference images and the new image (Base44's AI usage page), and what those credits cost you.
2. Set its price per check in Admin › Model prices (or `npm run set-price -- --model base44.identity-check --unit check --credits <n> --direct-cost-usd <cost per check> --lowest-credit-price-usd <cheapest credit price>` on the ledger host).
3. Make a character with two clear reference images, then make one image with it in the Create tab. Its drift score should appear in the character's Identity history. If every image comes back "couldn't be scored", the automatic model doesn't read images: pass a named vision model to `gatewayModel` in `src/lib/providers/base44-identity.server.js`.
4. Set `launched: true` on the identity-check model in `src/lib/models.js`.

How it works: the reference images and the new image go to the gateway as image URLs (signed, valid for an hour) with the character's name, appearance and wardrobe, and a request for JSON `{contains_character, drift, differences}`. Nothing else about the workspace is sent. The drift score is a model's judgement, so the product says "consistent characters, with honest limits", never "perfect".

## Switching on ad copy variants (Base44 AI gateway)

The Ads tab's "Write variants" (Section 25) is built and tested against a stand-in for the gateway, with no paid calls. Until it has a price it refuses before anything is reserved. To switch it on:

1. Find what one request for up to 5 variants costs in Base44 AI credits (Base44's AI usage page), and what those credits cost you.
2. Set its price per variant in Admin › Model prices (or `npm run set-price -- --model base44.ad-copy --unit variant --credits <n> --direct-cost-usd <cost per variant> --lowest-credit-price-usd <cheapest credit price>` on the ledger host). Members are charged only for the variants actually saved.
3. Write three variants for a product with one approved claim. Each should become a draft ad that quotes the claim word for word and fails its checks until a brand approver approves it.
4. Set `launched: true` on the ad-copy model in `src/lib/models.js`.

How it works: the product's name, description, facts and price, the chosen approved claims and real testimonials, and the member's notes go to the gateway, marked as data, with rules to invent no claims, testimonials, reviews, ratings or endorsements. Nothing else about the workspace is sent. Whatever comes back is checked like any other ad, so a claim the model invents is flagged, never exported.

Reading product pages (Section 25, no AI): Studio fetches the page itself, over https only, after the member confirms the site is theirs or they may use it. Host names are looked up with DNS over HTTPS at `cloudflare-dns.com` (the worker runtime has no DNS of its own), and the page is refused if any address is private, loopback, link-local or shared; every redirect is checked the same way, at most 3, and pages over 1.5 MB or that aren't HTML are refused. The environment's network must allow `cloudflare-dns.com` and the shop sites members read from.

## Switching on short-video variants (Base44 AI gateway)

The Shorts tab's "Write variants" (Section 26) is built and tested against a stand-in for the gateway, with no paid calls. Until it has a price it refuses before anything is reserved. To switch it on:

1. Find what one request for up to 4 variants costs in Base44 AI credits, and what those credits cost you.
2. Set its price per variant in Admin › Model prices (or `npm run set-price -- --model base44.viral-variants --unit variant --credits <n> --direct-cost-usd <cost per variant> --lowest-credit-price-usd <cheapest credit price>` on the ledger host). Members are charged only for variants added to the test.
3. Write two variants for a test with a clear idea. Each should arrive with a hook, beats, captions and a hypothesis; a variant with no hypothesis, or one that promises reach, is dropped and not charged.
4. Set `launched: true` on the short-video variants model in `src/lib/models.js`.

How it works: the test's idea, platforms, length and main number, the names and hooks of its existing variants, the brand voice and banned words, and the patterns from the workspace's own results go to the gateway, marked as data. Nothing else about the workspace is sent.

## Switching on video (Runway)

**Switched on 2027-01-01.** Priced from Gen-4.5's $0.12 a second (Runway's API pricing page) with the standard formula: 144 credits a second. The owner's test 5-second clip was charged the quoted 720 credits.

Video is built and tested against a stand-in for Runway, with no paid calls. To switch it on:

1. Create a Runway developer account, add billing, and make an API key.
2. Store it as `RUNWAY_API_KEY` in Base44's Secrets. Video then appears in each project's Create tab, but it can't run until step 3.
3. Set its price per second on the ledger host, from Runway's confirmed cost:
   `npm run set-price -- --model runway.video --unit second --credits <n> --direct-cost-usd <cost per second> --lowest-credit-price-usd <cheapest credit price>`.
4. Make one short test video. If Runway rejects the request, check the settings block at the top of `src/lib/providers/runway-client.js` (model name, version header, ratio values) against Runway's current API reference; those were taken from public docs and weren't confirmed with a live key.
5. Set `launched: true` on the video model in `src/lib/models.js`, and change Video in `src/lib/formats.js` to `status: "available"` and `api: "Runway API"`. The landing page then shows Video as **Available now** (a test checks that these agree).

How it works: approving a video holds the credits and sends the job to Runway, then returns at once. The open Create tab checks every 10 seconds (Runway asks for no more than one check every 5 seconds), and the 15-minute background run checks too, so a video finishes even if nobody is watching. The finished MP4 (50 MB at most) is saved to the project's assets, and only its seconds are charged. A refusal or failure charges nothing. A job still unfinished after 30 minutes is stopped by the ledger without charge, and cancelled at Runway.

## Switching on voice (ElevenLabs)

**Switched on 2027-01-01.** The owner's test voice-over on the live app was charged the quoted credits, and Voice shows as Available now.

Voice is built and tested against a stand-in for ElevenLabs, with no paid calls. To switch it on:

1. Create an ElevenLabs account on a plan that allows commercial use (free tiers don't), and make an API key.
2. Store it as `ELEVENLABS_API_KEY` in Base44's Secrets. Voice then appears in each project's Create tab, with the account's stock voices to choose from.
3. Set its price per 100 characters of script on the ledger host, from ElevenLabs' confirmed cost:
   `npm run set-price -- --model elevenlabs.voice --unit 100_characters --credits <n> --direct-cost-usd <cost per 100 characters> --lowest-credit-price-usd <cheapest credit price>`.
4. Make one short test voice-over. If the voice list is empty or the request is rejected, check the settings block at the top of `src/lib/providers/elevenlabs-client.js` against ElevenLabs' current API reference.
5. Set `launched: true` on the voice model in `src/lib/models.js`, and change Voice in `src/lib/formats.js` to `status: "available"` and `api: "ElevenLabs API"`.

How it works: the script is the words spoken, up to 2,000 characters, priced per 100 characters (worked out on the server). The brand kit's banned words are checked in the script. A voice-over comes back in seconds, so it runs like an image: approve, record, save the MP3 to the project's assets, and charge. A refusal or failure charges nothing. **Only stock voices are offered.** Cloned voices (a real person's voice) are hidden until a consent check against that person's Rights record is built, because cloning needs their consent for voice use.

### Switching on sound effects and ambience (Audio tab)

Built and tested against a stand-in, with no paid calls. It uses the same `ELEVENLABS_API_KEY` as voice, and ElevenLabs' sound generation endpoint. To switch it on:

1. Set its price per second of sound on the ledger host, from ElevenLabs' confirmed cost:
   `npm run set-price -- --model elevenlabs.sfx --unit second --credits <n> --direct-cost-usd <cost per second> --lowest-credit-price-usd <cheapest credit price>`.
2. Make one short sound from a project's Audio tab. If it's rejected, check `soundEffect` in `src/lib/providers/elevenlabs-client.js` (the length range, 0.5 to 22 seconds, is assumed) against ElevenLabs' current API reference.
3. Set `launched: true` on the sound effect model in `src/lib/models.js`.

How it works: the description (up to 300 characters) is checked by the text safety check, priced per started second, approved, made, saved to the project as a generated file and charged. A refusal or failure charges nothing. The file's provenance names the provider and model, which the track's rights record shows.

## Switching on music (Music tab)

Built and tested against a stand-in for ElevenLabs, with no paid calls. It uses the same `ELEVENLABS_API_KEY` as voice. Studio couldn't read ElevenLabs' pages directly while building this (January 2027), so everything below marked "as read" came from ElevenLabs' own pages as quoted in search results. Confirm each point on the live pages before switching on.

What Section 9 asks to be recorded:

| Item | As read (January 2027) | Confirm at |
|---|---|---|
| API publicly available | Yes: Eleven Music is in the public API, `POST https://api.elevenlabs.io/v1/music` | https://elevenlabs.io/docs/api-reference/music/compose |
| Pricing | Not confirmed: priced per generation time on the plan. Set Studio's price from the real cost of one track | The ElevenLabs pricing page |
| Limits | 3 seconds to 5 minutes per track (one page says 10 minutes; Studio uses 5). Output MP3 44.1 kHz 128 kbps | https://elevenlabs.io/docs/overview/capabilities/music |
| Content policy | Prompts mustn't include artist names, song titles or existing lyrics; no output that mimics a recording artist's voice or likeness; not for political, religious or certain regulated uses; not for stock music libraries | https://elevenlabs.io/music-terms and https://elevenlabs.io/music-rights |
| Commercial use | Paid self-serve plans: online and offline commercial use, except film, TV, radio and Studio Games (Enterprise only). Free tier: not cleared | https://elevenlabs.io/eleven-music-model-specific-terms |
| Output ownership | Not confirmed: check whether the terms assign ownership of outputs or grant a licence, and record it in the notes on Admin › Music terms | https://elevenlabs.io/eleven-music-model-specific-terms |
| Data retention | Not confirmed: check ElevenLabs' retention of prompts and outputs on the plan | ElevenLabs' privacy policy and data processing terms |

To switch it on:

1. Use a paid ElevenLabs plan whose Music Commercial Rights table allows your uses (advertising, social media, website).
2. In **Admin › Music terms**, record the plan, the terms page and version you checked, the permitted uses, any credit line, and notes on ownership and retention. Until this is confirmed, music can't be priced or made. Withdrawing the confirmation stops new tracks at once.
3. Set its price per second of music on the ledger host, from ElevenLabs' confirmed cost:
   `npm run set-price -- --model elevenlabs.music --unit second --credits <n> --direct-cost-usd <cost per second> --lowest-credit-price-usd <cheapest credit price>`.
4. Make one short instrumental from a project's Music tab. If it's rejected, check `compose` in `src/lib/providers/elevenlabs-client.js` (the field names, the `music_v1` model id and the length range are assumed) against ElevenLabs' current API reference.
5. Set `launched: true` on the music model in `src/lib/models.js`.

How it works: the controls (kind, moods, tempo, instruments, description, length, and optional vocals with the member's own confirmed lyrics) become the prompt. Before pricing and again before the job runs, Studio refuses requests that copy a specific song or ask for a named artist's voice or style, and the text safety check runs. A refusal from ElevenLabs (it recognises artists and songs too) is a policy failure and charges nothing. Each track is saved with its own Licence record, a snapshot of the confirmed terms, which anyone in the workspace can download as a text and JSON licence record from the Music tab. Tracks can be used in the Audio tab's mixes.

## Switching on languages (Languages tab)

Built and tested against stand-ins, with no paid calls. Transcription, preserved voices and dubbing use the same `ELEVENLABS_API_KEY` as voice; translation uses the Base44 AI gateway like script writing. ElevenLabs' pages couldn't be read directly while building this (January 2027); points below came from its pages as quoted in search results.

| Item | As read (January 2027) | Confirm at |
|---|---|---|
| Speech-to-text | `POST /v1/speech-to-text`, multipart, with `model_id` (Studio sends `scribe_v1`), `source_url` (a link to the file; older pages say `cloud_storage_url`), `diarize` for speakers and `language_code`. Returns words with times and `speaker_id`. **VERIFY WITH A REAL KEY** that words carry `logprob`: without it nothing is highlighted as unsure | https://elevenlabs.io/docs/api-reference/speech-to-text/convert |
| Preserved voices | Instant voice clone: `POST /v1/voices/add` with `name` and `files`. Deleting: `DELETE /v1/voices/{voice_id}` (**VERIFY**). ElevenLabs' own terms require the speaker's permission, which Studio checks as a consent record for dubbing in their voice | https://elevenlabs.io/docs/api-reference/voices/ivc/create |
| Dubbing | Each line is read with text-to-speech (Multilingual v2, 29 languages), as the Voice tab does. Studio doesn't use ElevenLabs' dubbing endpoint, so each line can be corrected and re-dubbed on its own | — |
| Pricing | Not confirmed: transcription per minute of audio; voice per character on the plan | The ElevenLabs pricing page |
| Data retention | Not confirmed: check retention of uploaded audio and cloned voices | ElevenLabs' privacy policy |

To switch it on:

1. Set prices on the ledger host from the confirmed costs:
   `npm run set-price -- --model elevenlabs.transcribe --unit minute --credits <n> --direct-cost-usd <cost per minute> --lowest-credit-price-usd <cheapest credit price>`
   `npm run set-price -- --model base44.translate --unit 1000_characters --credits <n> --direct-cost-usd <cost> --lowest-credit-price-usd <cheapest credit price>`
   Dubbing uses the `elevenlabs.voice` price (per 100 characters).
2. In a project's Languages tab, transcribe a short video, add French, translate, correct a flagged line, and dub it. If transcription is rejected, check `transcribe` in `src/lib/providers/elevenlabs-client.js` against the current API reference.
3. With a signed consent record (Rights, voice, "Dubbing" ticked), preserve a speaker's voice from a minute of clean speech, dub one line in it, then withdraw the consent and check the next dub is refused and the voice is gone from the ElevenLabs account.

## Image safety check (OpenAI moderation)

Built and tested against a stand-in for OpenAI's moderation endpoint, with no real calls. It's required before launch (Section 30), and Setup status lists it as missing until the key is set. To switch it on:

1. Make an API key in an OpenAI account (platform.openai.com). OpenAI doesn't charge for moderation calls, but it needs an account with an API key.
2. Store it as `OPENAI_MODERATION_KEY` in Base44's Secrets (how: `docs/BASE44_SETUP.md`, *Storing secrets*).
3. Optional, once OpenAI approves your organization for its CSAM image model (`omni-moderation-csam-latest`): add `OPENAI_CSAM_MODERATION` in Base44's Secrets with the value `on`.
4. Test it once: upload an ordinary photo (it should save), then make one image. If uploads fail with "The safety check didn't answer", check the settings block at the top of `src/lib/providers/openai-moderation.js` against OpenAI's current API reference.

What it checks:
- **Every image before it's stored:** uploads, reference images, consent photos and each generated image.
  - Images flagged as sexual are refused, because an image check can't tell an adult from a minor and Studio can't confirm a real person agreed.
  - A flagged generated image is discarded and the job settles as a policy block. The customer isn't charged, and the provider's cost counts as Studio's on the Profit report.
- **The request text (prompt and brand style) before it's priced.** Text about sexual content involving minors is refused. This is on top of Studio's own word check.
- **When the key is set but OpenAI doesn't answer** (after two retries), nothing is stored unchecked. An upload asks the person to try again, and a generated image is discarded as a technical failure, not charged.
- **Logs** record the categories and workspace only, never the image or the text.

Not covered:
- **Videos**, uploaded or generated. Studio can't pull frames out of a video on Base44's servers. A video's start image is checked (it's an image asset), and Runway applies its own moderation.
- **Images stored before the key was set.** They aren't checked again.
- **Images over 20 MB** are refused while the check is on.

Check with your lawyer:
- **Privacy:** images and prompts are sent to OpenAI for checking, so the privacy policy must name OpenAI. OpenAI's data-use terms for moderation couldn't be read from the build environment; check them on OpenAI's site.
- **Likely CSAM:** when the CSAM check flags an upload, Studio blocks it and logs the workspace, but does nothing else. Reporting duties and what to do with the account are decisions for you and your lawyer.

## Ad builder (available) and publishing (Meta and Google Ads built, TikTok upload built)

Each project has an **Ads** tab. An ad has a name, platforms, copy, a call to action, an https destination and up to 10 of the project's images and videos. Studio checks it live against each platform's rules (`src/lib/ad-specs.js`), and checks again on the server before a sheet is downloaded:

| Platform | Text | Files |
|---|---|---|
| Meta | Primary text 125 and headline 40 characters before they may be cut off (warnings, because longer text is allowed) | Feed: 1:1 or 4:5 image or video. Stories and Reels: 9:16 |
| Google Ads (responsive display) | Headline 30, long headline 90, description 90, business name 25 (hard limits) | At least one 1.91:1 image (600×314 or larger) and one 1:1 image (300×300 or larger), 5 MB each |
| TikTok | Ad text up to 100 characters, no emoji | 9:16 video, 540×960 or larger, 5 to 60 seconds, with sound (sound can't be checked automatically, so it's a reminder) |

Shapes allow 3% tolerance, except Google Ads images, which Google holds to 1%. Before anything leaves Studio:
- an uploaded file needs a licence that allows commercial use
- a generated file showing a person needs that person's consent for advertising
- the brand kit's banned words are refused

The ad sheet is a CSV with the settings and each file per placement, with links that work for 24 hours. It's for entering in the platform's ads manager; it isn't the platform's own bulk-import format. Re-check the figures on the platforms' help pages from time to time.

### Sending to Meta (built, waiting for the Meta app)

An owner or admin connects the workspace's Meta account in **Settings → Meta ad account**, then chooses the ad account and Facebook Page. From an ad that passes Meta's checks, **Send to Meta, paused** asks for a daily budget and countries, and a confirmation that the ad isn't about credit, jobs, housing, or social issues, elections or politics. Studio doesn't send Meta's special ad categories yet.

Studio then creates, all **PAUSED**:
- a campaign (Traffic objective)
- an ad set (the budget, the countries, people 18 and over, optimised for link clicks)
- one ad per image or video that fits Feed or Stories

Images are uploaded straight away. For a video, Meta fetches it from a short-lived link and processes it, which usually takes a few minutes. Its paused ad is added once Meta finishes: the open Ads tab checks every 10 seconds, and the 15-minute background run checks too. If Meta can't process a video, or it isn't ready within 30 minutes, the whole campaign is deleted and the send is marked failed, so nothing half-made is left. Each check claims the send first, so two checks never add the same video's ad twice, and a busy Meta is simply tried again on the next check. Meta makes the video's thumbnail (video ads need one).

Nothing runs or spends until the customer turns it on in Ads Manager, where they can change anything first. Meta charges the customer's ad account; Studio credits aren't used. If any step fails, Studio deletes the campaign it made and records whether that worked.

Safety:
- The access token is stored only encrypted (AES-GCM, key in `META_TOKEN_KEY`) and never reaches the browser. Calls carry `appsecret_proof`.
- Sign-in uses a signed, 15-minute, one-time state tied to the workspace. The person must still be an owner or admin when Meta sends them back.
- Only owners and admins can connect or send, because sending sets a budget.
- A second send of the same ad is refused while one is under way (up to 40 minutes, covering video processing).
- Budgets are converted only for currencies whose smallest unit is confirmed (`CURRENCY_UNITS` in `src/lib/providers/meta-ads.js`); other currencies are refused.

To switch it on (the step-by-step version, with a test plan and troubleshooting, is `docs/META_SETUP.md`):
1. At developers.facebook.com, create a **Business** app, add **Facebook Login for Business** and the **Marketing API**, and add `<APP_URL>/api/public-routes/meta/callback` as a valid OAuth redirect address.
2. Request **Advanced Access** for `ads_management`, `business_management`, `pages_show_list`, `pages_read_engagement` and `pages_manage_ads` (App Review; Meta asks for a screen recording of the flow). Until approved, only people with a role on the app can connect.
3. Add `META_APP_ID`, `META_APP_SECRET` and `META_TOKEN_KEY` in Base44's Secrets (the last is a long random value, for example from `openssl rand -base64 48`; changing it later means reconnecting). `APP_URL` must be set.
4. Connect a test ad account, send one ad, and check it in Ads Manager. If Meta rejects a setting, check the block marked VERIFY at the top of `src/lib/providers/meta-ads.js` (Marketing API v27.0, January 2027).

Long-lived tokens last about 60 days; Settings warns a week ahead and offers **Connect again**. Reconnecting as the same Meta person keeps the chosen ad account and Page.

The connection uses the Meta sign-in of the person who made it, so it's **disconnected automatically** when that person is removed from the workspace, leaves, or deletes their account. The remover is told, and an owner or admin can connect again. A send interrupted part-way (the server stopped mid-send) is settled by the background run after 40 minutes: what it made is deleted if possible, and the record says so. An ad can't be deleted while it's still being sent. After a sign-in, Settings shows only fixed messages for a short code in the address, never text taken from the address.

### Sending to Google Ads (built, waiting for the developer token)

An owner or admin connects the workspace's Google account in **Settings → Google Ads account**, then chooses the Google Ads account. Accounts the Google account reaches directly are listed, and so are the accounts one level under any manager account it reaches. Manager accounts themselves can't run ads, so they aren't listed. From an ad that passes the Google checks, **Send to Google Ads, paused** asks for:
- a daily budget
- the most to pay per click (bidding is manual CPC)
- countries
- the declaration Google requires on every campaign: that the ad isn't political advertising aimed at the EU

Studio then makes one all-or-nothing request: the images, a budget, a **paused** Display campaign targeting those countries, an ad group and one responsive display ad. If Google refuses any part, nothing is created, and the reason is shown. If Google's answer is lost (a timeout), Studio says it can't tell whether the campaign was made, rather than sending again. A send still under way after 10 minutes was interrupted, and the background run records that.

The connection stores an encrypted refresh token and uses the Google sign-in of the person who made it. Like Meta, it's disconnected when that person is removed, leaves or deletes their account. **Disconnect** also asks Google to revoke it.

Setup (the step-by-step version, with what each message means, is `docs/GOOGLE_ADS_SETUP.md`):
1. **Developer token:** in a Google Ads manager account, open Admin → API Center and apply. A new token has **Test Account Access**, which only works with Google Ads test accounts. Apply for **Basic Access** before real accounts can be used.
2. **OAuth client:** in Google Cloud, enable the Google Ads API, set up the OAuth consent screen, and create a **Web application** OAuth client. Add `<APP_URL>/api/public-routes/google-ads/callback` as an authorised redirect URI. While the consent screen is in "Testing", Google ends sign-ins after 7 days, so publish it before real use.
3. Add `GOOGLE_ADS_DEVELOPER_TOKEN`, `GOOGLE_ADS_CLIENT_ID`, `GOOGLE_ADS_CLIENT_SECRET` and `GOOGLE_ADS_TOKEN_KEY` in Base44's Secrets (the last is a long random value, for example from `openssl rand -base64 48`; changing it later means reconnecting). `APP_URL` must be set.
4. Connect a **test account**, send one ad, and check it in Google Ads. The request follows Google's published API definitions for v26 and Google's own Python examples. It hasn't yet been tried against a real account: see the VERIFY line at the top of `src/lib/providers/google-ads.js`.

Google Ads has no link that opens one campaign without Google's internal ids, so the history links to the campaigns page and names the account number to switch to.

### Uploading to TikTok (built, waiting for the TikTok app)

For TikTok, Studio **uploads** rather than sends: it doesn't create a campaign. An owner or admin connects the workspace's TikTok ad account in **Settings → TikTok ad account**. TikTok's sign-in lets them tick the ad accounts Studio may use; with more than one, they choose one. From an ad that passes the TikTok checks, **Upload to TikTok** asks for the name shown on the ad and, optionally, one of the project's square images as its picture. Studio then:
1. uploads the picture (if chosen) and creates a TikTok **identity** with that name and picture, or reuses the one it made last time if neither changed;
2. uploads each of the ad's 9:16 videos to the ad account's library by a short-lived link.

The customer then builds the ad in TikTok Ads Manager: a campaign, an ad group, and an ad using those videos, that identity, and the copy from the ad sheet. Nothing runs or spends until they do. If an upload stops part-way, the history says how many videos arrived; they stay in the library. An upload still under way after 10 minutes was interrupted, and the background run records that. The connection stores TikTok's long-term access token encrypted; it's disconnected when the person who made it is removed, leaves or deletes their account, and **Disconnect** asks TikTok to revoke it.

Why not one-click paused campaigns as for Meta and Google: on 1 January 2027 TikTok stopped creating its older manual Sales, App and Lead campaigns through the API, in favour of its automated **Smart+** campaigns. The only Smart+ goal that fits Studio's ads is website conversions, which needs a **TikTok Pixel** on the customer's site, and TikTok's published definitions don't say which of its settings go together for that goal. Once a TikTok test account is available, one-click paused Smart+ campaigns can be added and checked with a real send.

Setup (the step-by-step version, with what each message means, is `docs/TIKTOK_SETUP.md`):
1. A **TikTok for Business** account (TikTok doesn't onboard personal accounts or individual developers), then register as a developer in the TikTok API for Business portal and create an app.
2. In the app, ask for the permissions to manage ad accounts, upload creative files and manage identities, and set the **Advertiser redirect URL** to `<APP_URL>/api/public-routes/tiktok/callback`. TikTok reviews the app before it can be used.
3. Add `TIKTOK_APP_ID`, `TIKTOK_APP_SECRET` and `TIKTOK_TOKEN_KEY` in Base44's Secrets (the last is a long random value, for example from `openssl rand -base64 48`; changing it later means reconnecting). `APP_URL` must be set.
4. Connect an ad account, upload one ad with a video under about 10 MB (TikTok's advice for uploads by link), and check the video and identity appear in TikTok Ads Manager. The requests follow TikTok's official SDK and a field-by-field mirror of TikTok's documentation (the open-source Go SDK `bububa/tiktok-business`). They haven't yet been tried against a real account: see the VERIFY line at the top of `src/lib/providers/tiktok-ads.js`.

### When a platform refuses Studio's access

If Meta, Google Ads or TikTok turns down a workspace's stored sign-in (access removed on the platform, the sign-in cancelled there, or the stored sign-in no longer readable), Studio marks the connection. Settings then says "… refused Studio's access" with a **Connect again** button, and the Ads tab asks for that instead of offering to send. Connecting again or disconnecting clears the mark.

Studio also finds a refused sign-in on its own, before anyone tries to send. Once a day the background run (the `adConnections` step) tries each connected account with the cheapest call each platform offers: listing the Meta ad accounts, getting a Google access token, listing the TikTok ad accounts. It tries at most 40 accounts a run, skips a platform that isn't set up, and counts only a refusal: a busy or failing platform is tried again the next day. When a connection is refused, whether by this check or during a send, or a Meta sign-in passes its expiry date, the workspace's owners and admins get one **Ad account connections** notification: in their inbox, by email and by push, following their notification settings. It is never held for a daily summary. They aren't told again until someone connects again or disconnects.

## Setup status

The platform admin's **Setup status** page (`/admin/setup`) lists video, voice, Meta, Google Ads and TikTok as optional items. While unset they show as "Optional, not set up" and don't count against the total. A key too short to be real shows as needing fixing. For Meta, the page:
- checks all three secrets and APP_URL
- asks Meta whether the app ID and secret belong together (with an app access token, sent only to Meta)
- once that passes, shows how many workspaces are connected, expired or expiring within a week, and how many sends failed in the last 7 days; any failed send needs attention

For Google Ads it checks the four secrets and APP_URL, and counts connected workspaces and failed sends. Google can only confirm the secrets when someone connects. TikTok works the same way: three secrets and APP_URL, connected workspaces and failed uploads.

## Rules every new provider follows (Section 11)

- Only code in `src/lib/providers/` may call it, and only for a job the ledger has already reserved.
- Its price per unit goes in `src/lib/models.js`, and it gets added to `MODELS`. Only then does the landing page show the format as **Available now** (a test checks this).
- Brief failures are retried with `withRetry`. A paid call is repeated only when it clearly wasn't carried out.
- Its key is stored in Base44 Secrets and read with `secrets.get()`, never written into the code.
- **Voice cloning:** only for a person whose consent record covers voice use (Rights).

## Sources (January 2027)

- Video: [Sora, Veo and Runway compared](https://www.forasoft.com/blog/article/text-to-video-api-comparison), [Sora discontinued and Veo pricing](https://dev.to/skilaai/google-just-made-ai-video-50-cheaper-openai-killed-sora-heres-the-new-pricing-math-1ag4), [video API pricing 2026](https://apiframe.ai/blog/ai-video-api-pricing-2026), [official per-second rates](https://invideo.io/blog/ai-video-model-pricing)
- Voice: [text-to-speech APIs 2026](https://deepgram.com/learn/best-text-to-speech-apis-2026), [ElevenLabs vs Google](https://elevenlabs.io/blog/elevenlabs-vs-google-tts), [OpenAI TTS alternatives](https://elevenlabs.io/blog/openai-tts-alternatives)
- Google Ads: [API definitions, v26](https://github.com/googleapis/googleapis/tree/master/google/ads/googleads/v26), [official Python examples](https://github.com/googleads/google-ads-python/tree/main/examples)
- Moderation: request and response shapes from OpenAI's official JavaScript library, `openai` 7.83.0 on npm (`resources/moderations.d.ts`); [moderation guide](https://developers.openai.com/api/docs/guides/moderation) and [API reference](https://developers.openai.com/api/reference/resources/moderations/methods/create), found by search but not readable from the build environment
- Ads: [Meta Marketing API](https://developers.facebook.com/docs/marketing-api), [TikTok API for Business](https://ads.tiktok.com/help/article/marketing-api?lang=en), [advertising APIs 2026](https://unified.to/blog/13_advertising_apis_to_integrate_with_in_2026_google_ads_meta_ads_tiktok_ads_and_unified_advertising_apis)

Most of these sources are vendor blogs or aggregators, and their prices disagree, so check each vendor's own pricing page before signing up.
