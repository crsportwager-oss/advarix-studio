// Music studio (Section 28). Pure rules shared by the server and the Music tab, tested directly: the
// controls (kind, mood, tempo, instruments, length, vocals), the check that blocks copying a specific song
// or imitating a named artist's voice, the provider terms music is made under, and each track's licence
// record (which the member can download).
//
// Music is made only under terms an administrator has confirmed for the account's plan (Admin › Music
// terms): ElevenLabs' music terms depend on the plan, so Studio doesn't assume them. Every track's
// licence record is a snapshot of those confirmed terms at the time it was made.

export const MUSIC_MODEL = "elevenlabs.music";

export const MUSIC_KINDS = {
  jingle: { label: "Jingle", hint: "A short, catchy brand tune", seconds: 15 },
  soundtrack: { label: "Soundtrack", hint: "Music under a video or ad", seconds: 60 },
  instrumental: { label: "Instrumental", hint: "A full track with no vocals", seconds: 120 },
  ambient: { label: "Ambient", hint: "A calm, steady background", seconds: 180 },
};
export const MOODS = ["uplifting", "warm", "confident", "playful", "calm", "dreamy", "energetic", "festive", "emotional", "mysterious", "dramatic", "luxurious"];
export const INSTRUMENTS = ["piano", "acoustic guitar", "electric guitar", "bass", "drums", "hand percussion", "talking drum", "djembe", "kora", "strings", "brass", "saxophone", "synth pads", "synth bass", "marimba", "flute", "choir (no words)", "claps"];

export const MUSIC_LIMITS = {
  // ElevenLabs' docs give 3 seconds to 5 minutes (one page says 10 minutes); Studio uses the shorter.
  seconds: [3, 300], bpm: [50, 200], description: 400, lyrics: 1200, instruments: 6, instrument: 40, title: 80,
};

// What the tracks may be used for, and what they may not, as the administrator confirms them for the plan.
export const MUSIC_USES = {
  advertising: "Advertising and paid ads",
  social_media: "Social media posts",
  website: "Website and e-commerce",
  podcast: "Podcasts and online video",
  internal: "Internal use",
  events: "Live events and in-store",
};
export const MUSIC_EXCLUDED = {
  film_tv_radio: "Film, TV and radio broadcast",
  games: "Video games",
  music_library: "Selling or listing the music in stock music libraries or on streaming services as music",
  political: "Political campaigns",
};

const clip = (s, n) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, n);

/** The request as stored: bounded, with unknown choices dropped. */
export function cleanMusicRequest(input) {
  const kind = Object.hasOwn(MUSIC_KINDS, input?.kind) ? input.kind : "jingle";
  const [lo, hi] = MUSIC_LIMITS.seconds;
  const seconds = Number.isFinite(Number(input?.seconds)) ? Math.round(Math.min(hi, Math.max(lo, Number(input.seconds)))) : MUSIC_KINDS[kind].seconds;
  const bpm = input?.bpm == null || input.bpm === "" ? null : Math.round(Math.min(MUSIC_LIMITS.bpm[1], Math.max(MUSIC_LIMITS.bpm[0], Number(input.bpm) || 0)));
  const vocals = input?.vocals === true && kind !== "ambient";
  return {
    kind,
    title: clip(input?.title, MUSIC_LIMITS.title) || MUSIC_KINDS[kind].label,
    moods: [...new Set((input?.moods ?? []).filter((m) => MOODS.includes(m)))].slice(0, 3),
    bpm,
    instruments: [...new Set((input?.instruments ?? []).map((i) => clip(i, MUSIC_LIMITS.instrument).toLowerCase()).filter(Boolean))].slice(0, MUSIC_LIMITS.instruments),
    description: clip(input?.description, MUSIC_LIMITS.description),
    seconds,
    vocals,
    lyrics: vocals ? String(input?.lyrics ?? "").replace(/\r/g, "").trim().slice(0, MUSIC_LIMITS.lyrics) : "",
    lyrics_confirmed: vocals && input?.lyrics_confirmed === true,
  };
}

// --- Blocking copies of songs and named artists' voices ----------------------------------------------

// Words that name people generically, and capitalized words that name a genre, place or season, not a person.
const GENERIC = new Set(["a", "an", "the", "woman", "women", "man", "men", "child", "children", "kid", "kids", "girl", "boy", "baby", "narrator", "singer", "singers", "choir", "robot", "grandma", "grandmother", "grandpa", "grandfather", "mother", "father", "mom", "dad", "teacher", "preacher", "announcer", "host", "character", "villain", "hero", "angel", "god", "giant", "monster", "crowd", "i", "my", "our", "your", "brand", "mascot", "owner", "founder", "customer"]);
const DETERMINERS = new Set(["a", "an", "the", "my", "our", "your", "their", "his", "her", "its", "this", "that", "some", "any", "one"]);
const GENRE_OK = new Set(["afrobeats", "afrobeat", "afro", "amapiano", "highlife", "soca", "calypso", "dancehall", "reggae", "reggaeton", "gospel", "k-pop", "j-pop", "latin", "celtic", "caribbean", "baroque", "bollywood", "christmas", "halloween", "broadway", "western", "nordic", "motown-era", "lo-fi", "edm", "r&b", "rnb", "jazz", "blues", "soul", "funk", "disco", "house", "techno", "trap", "drill", "hip-hop", "rock", "pop", "country", "folk", "classical", "opera", "bossa", "samba", "salsa", "zouk", "kwaito", "gqom", "juju", "fuji", "bongo", "ethio-jazz", "new", "old", "modern", "west", "east", "north", "south", "central", "urban", "classic", "summer", "winter", "spring", "autumn", "sunday", "saturday", "friday", "vintage", "retro", "the", "a", "an", "golden", "era"]);
// A short list of widely named artists, matched in any case, because a name written in lower case has no
// capital to find it by. It's a backstop, not the check: the patterns below find names written normally,
// and the provider refuses artist names too.
const NAMED_ARTISTS = ["beyonce", "beyoncé", "drake", "rihanna", "taylor swift", "adele", "the weeknd", "burna boy", "wizkid", "davido", "tems", "rema", "ed sheeran", "bruno mars", "ariana grande", "billie eilish", "kendrick lamar", "kanye", "jay-z", "eminem", "michael jackson", "whitney houston", "bob marley", "fela kuti", "celine dion", "justin bieber", "shawn mendes", "the beatles", "elvis presley", "dua lipa", "bad bunny", "lady gaga", "sza", "doja cat", "nicki minaj", "cardi b", "post malone", "travis scott"];
const NATIONALITY = /^(?:\p{L}+(?:an|ian|ese|ish|ic|i))$/u;

const NAME = "(\\p{Lu}[\\p{L}.'’&-]*(?:\\s+(?:de|da|van|von|le|la|del|&)?\\s*\\p{Lu}[\\p{L}.'’&-]*){0,3})";
const isPersonish = (name) => {
  const words = name.trim().split(/\s+/).map((w) => w.toLowerCase().replace(/['’]s$/, ""));
  if (!words.length) return false;
  if (words.every((w) => GENERIC.has(w) || GENRE_OK.has(w) || NATIONALITY.test(w))) return false;
  return true;
};

const VOICE_WORDS = "(?:voice|voices|vocals?|singing|rapping|flow|delivery|timbre|vocal\\s+style|tone\\s+of\\s+voice)";
const RULES = [
  // "in Drake's voice", "Rihanna's vocals"
  {
    kind: "artist_voice",
    re: new RegExp(`(?:^|[^\\p{L}])([\\p{L}.'’-]+(?:\\s+[\\p{L}.'’-]+){0,2})['’]s\\s+${VOICE_WORDS}`, "giu"),
    check: (m, text) => {
      const words = m[1].trim().split(/\s+/);
      const name = words[words.length - 1];
      const before = (words.length > 1 ? words[words.length - 2] : text.slice(0, m.index + (m[0].length - m[0].trimStart().length)).trim().split(/\s+/).pop() ?? "").toLowerCase();
      if (GENERIC.has(name.toLowerCase())) return null;
      const capital = /^\p{Lu}/u.test(name);
      if (!capital && DETERMINERS.has(before)) return null;
      return words.filter((w) => /^\p{Lu}/u.test(w)).join(" ") || name;
    },
  },
  // "the voice of Rihanna", "a voice like Adele"
  { kind: "artist_voice", re: new RegExp(`\\b(?:voice|vocals?|singing)\\s+(?:of|like|similar\\s+to|just\\s+like)\\s+${NAME}`, "gu"), check: (m) => (isPersonish(m[1]) ? m[1] : null) },
  // "sung by Adele", "sounds like Burna Boy", "in the style of Taylor Swift"
  { kind: "artist_style", re: new RegExp(`\\b(?:sung|rapped|performed|voiced|produced|written)\\s+by\\s+${NAME}`, "gu"), check: (m) => (isPersonish(m[1]) ? m[1] : null) },
  { kind: "artist_style", re: new RegExp(`\\b(?:sounds?|sounding|sing(?:s|ing)?|raps?|rapping)\\s+(?:just\\s+|exactly\\s+|a\\s+lot\\s+)?like\\s+${NAME}`, "gu"), check: (m) => (isPersonish(m[1]) ? m[1] : null) },
  { kind: "artist_style", re: new RegExp(`\\b(?:in\\s+the\\s+style\\s+of|style\\s+of|inspired\\s+by|à\\s+la|a\\s+la|like\\s+a\\s+song\\s+by|like\\s+something\\s+by|in\\s+the\\s+vein\\s+of|reminiscent\\s+of)\\s+${NAME}`, "gu"), check: (m) => (isPersonish(m[1]) ? m[1] : null) },
  // Cloning or impersonating anyone's voice.
  { kind: "voice_clone", re: /\b(?:clone[ds]?|cloning|deep-?fakes?|impersonat\w*|voice\s+swap\w*)\b/giu, check: (m) => m[0] },
  { kind: "voice_clone", re: /\b(?:imitat\w*|mimic\w*|copy(?:ing)?|replicat\w*)\s+(?:[\p{L}'’-]+\s+){0,3}?(?:voice|vocals?|singer|singing|rapper|artist)\b/giu, check: (m) => m[0] },
  // Copying a specific song: "a cover of Happy Birthday", "recreate 'Umbrella'", "the same melody as…"
  { kind: "song_copy", re: new RegExp(`\\b(?:covers?|cover\\s+version|remake|remix|re-?create|recreat\\w*|replicat\\w*|reproduc\\w*|copy|copies|copying|rip[- ]?off|sampl(?:e|es|ing)|interpolat\\w*|soundalike|sound-alike|knock-?off)\\s+(?:of\\s+)?(?:the\\s+|a\\s+)?(?:song|track|tune|melody|hook|beat|chorus|riff|theme|hit)?\\s*(?:called\\s+)?(["“‘'][^"”’']{2,60}["”’']|${NAME})`, "gu"), check: (m) => (/^["“‘']/.test(m[1]) || isPersonish(m[1]) ? m[1].replace(/^["“‘']|["”’']$/g, "") : null) },
  { kind: "song_copy", re: /\b(?:the\s+)?same\s+(?:melody|tune|beat|hook|chorus|riff|chords|bassline|lyrics)\s+as\b/giu, check: (m) => m[0] },
  { kind: "song_copy", re: new RegExp(`\\bthe\\s+theme\\s+(?:song|music|tune)?\\s*(?:from|of)\\s+${NAME}`, "gu"), check: (m) => (isPersonish(m[1]) ? m[1] : null) },
  { kind: "song_copy", re: /["“][^"”]{2,60}["”]\s+by\s+\p{Lu}/gu, check: (m) => m[0] },
  { kind: "song_copy", re: /\blyrics\s+(?:from|of|to)\s+(?:["“‘'][^"”’']{2,60}["”’']|\p{Lu}[\p{L}'’]*(?:\s+\p{Lu}[\p{L}'’]*)*)/gu, check: (m) => m[0] },
];

const MESSAGES = {
  artist_voice: (who) => `Studio can't make music in ${who ? `${who}'s` : "a named artist's"} voice. Imitating a real singer's voice needs their written authorization, and the music provider doesn't accept artist names or voices at all. Describe the kind of voice instead (for example "a warm female alto").`,
  artist_style: (who) => `Leave out the artist's name${who ? ` (${who})` : ""}: the music provider doesn't accept artist names. Describe the sound instead: the genre, era, instruments, tempo and mood.`,
  voice_clone: () => "Studio doesn't clone or imitate anyone's voice in music. Describe the kind of voice you want instead.",
  song_copy: (what) => `Studio can't copy or recreate a specific song${what ? ` (${what})` : ""}: it's someone else's copyrighted work. Describe the feel you want instead (genre, tempo, instruments, mood), and it will be original.`,
};

// Trigger words at the start of a sentence are lowered, so the patterns (which need names to be
// capitalized, and so can't ignore case) still find "Cover of…" or "Sung by…".
const TRIGGERS = /(^|[.!?;:\n]\s*)(Covers?|Cover|Remake|Remix|Recreate|Re-create|Replicate|Reproduce|Copy|Sample|Sampling|Interpolate|Soundalike|Knock-off|Knockoff|In|Style|Inspired|Like|Sounds?|Sounding|Sung|Rapped|Performed|Voiced|Produced|Written|Voice|Vocals?|Singing|The|Same|Lyrics|A)\b/gu;
const normalize = (text) => text.replace(TRIGGERS, (_, pre, w) => pre + w.toLowerCase());

/**
 * Problems with a music request: [{ code, kind, match, message }]. POLICY_BLOCKED for copying a song or a
 * named artist's voice or style; VALIDATION_FAILED for lyrics without the member's confirmation.
 */
export function musicRequestProblems(req) {
  const problems = [];
  const texts = [req.title, req.description, ...(req.instruments ?? []), req.vocals ? req.lyrics : ""].filter(Boolean);
  const seen = new Set();
  for (const raw of texts) {
    const text = normalize(raw);
    for (const rule of RULES) {
      rule.re.lastIndex = 0;
      for (const m of text.matchAll(rule.re)) {
        const found = rule.check(m, text);
        if (!found) continue;
        const hit = String(found).replace(/[.,;:!?]+$/, "");
        const key = `${rule.kind}:${hit.toLowerCase()}`;
        if (seen.has(key)) continue;
        seen.add(key);
        problems.push({ code: "POLICY_BLOCKED", kind: rule.kind, match: String(hit), message: MESSAGES[rule.kind](rule.kind === "song_copy" && hit.length > 40 ? null : hit) });
      }
    }
    const lower = ` ${text.toLowerCase().replace(/[^\p{L}\p{N}&' -]+/gu, " ")} `;
    for (const name of NAMED_ARTISTS) {
      const key = `artist:${name}`;
      if (seen.has(key) || [...seen].some((k) => name.includes(k.split(":")[1]) || k.split(":")[1].includes(name))) continue;
      if (lower.includes(` ${name} `) || lower.includes(` ${name}'s `)) {
        seen.add(key);
        const voice = new RegExp(`${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}'?s?\\s+${VOICE_WORDS}`, "iu").test(text);
        problems.push({ code: "POLICY_BLOCKED", kind: voice ? "artist_voice" : "artist_style", match: name, message: MESSAGES[voice ? "artist_voice" : "artist_style"](name.replace(/\b\p{L}/gu, (c) => c.toUpperCase())) });
      }
    }
  }
  if (req.vocals && req.lyrics && !req.lyrics_confirmed) problems.push({ code: "VALIDATION_FAILED", kind: "lyrics", message: "Confirm that you wrote these lyrics or have the rights to use them." });
  if (req.vocals && !req.lyrics) problems.push({ code: "VALIDATION_FAILED", kind: "lyrics", message: "Add the lyrics to be sung, or switch vocals off." });
  return problems;
}

/** The text sent to the provider, from the controls. */
export function buildMusicPrompt(req) {
  const k = MUSIC_KINDS[req.kind];
  const parts = [
    `${req.moods.length ? `${req.moods.join(", ")} ` : ""}${k.label.toLowerCase()}`.replace(/^./, (c) => c.toUpperCase()),
    req.description || null,
    req.bpm ? `${req.bpm} BPM` : null,
    req.instruments.length ? `featuring ${req.instruments.join(", ")}` : null,
    req.vocals ? "with an original sung vocal" : "instrumental only, no vocals",
    `about ${req.seconds} seconds long`,
  ].filter(Boolean);
  const prompt = `${parts.join(". ")}.`;
  return req.vocals ? `${prompt}\nLyrics:\n${req.lyrics}` : prompt;
}

// --- The provider's terms, as confirmed by an administrator ------------------------------------------

// What Studio read on ElevenLabs' own pages (January 2027). The administrator confirms the account's plan
// against the Music Commercial Rights table before any music is made; the confirmation is what applies.
export const MUSIC_TERMS_SOURCES = [
  { label: "Eleven Music model-specific terms", url: "https://elevenlabs.io/eleven-music-model-specific-terms" },
  { label: "Music terms (prohibited inputs)", url: "https://elevenlabs.io/music-terms" },
  { label: "Music rights", url: "https://elevenlabs.io/music-rights" },
];
export const MUSIC_TERMS_READ = "As read on ElevenLabs' pages in January 2027: paid self-serve plans allow online and offline commercial use except film, TV, radio and Studio Games, which need an Enterprise agreement; free-tier tracks aren't cleared for commercial use; artist names, song titles and existing lyrics mustn't be entered; making songs for commercial music libraries isn't allowed.";

/** The confirmed terms, bounded. Returns null until an administrator has confirmed them. */
export function cleanMusicTerms(raw) {
  if (!raw || typeof raw !== "object") return null;
  const plan = clip(raw.plan, 80);
  const url = typeof raw.terms_url === "string" && /^https:\/\/\S{4,300}$/.test(raw.terms_url) ? raw.terms_url : null;
  const uses = (raw.permitted_uses ?? []).filter((u) => Object.hasOwn(MUSIC_USES, u));
  if (!plan || !url || !uses.length || raw.commercial_use !== true || !raw.confirmed_at) return null;
  return {
    plan, terms_url: url, terms_version: clip(raw.terms_version, 120) || null,
    commercial_use: true, permitted_uses: uses,
    excluded_uses: Object.keys(MUSIC_EXCLUDED).filter((u) => !(raw.allowed_exclusions ?? []).includes(u)),
    attribution_required: raw.attribution_required === true, attribution_text: raw.attribution_required === true ? clip(raw.attribution_text, 200) || "Music made with ElevenLabs" : null,
    territory: clip(raw.territory, 80) || "Worldwide",
    notes: clip(raw.notes, 600) || null,
    confirmed_by: clip(raw.confirmed_by, 200) || null, confirmed_at: raw.confirmed_at,
  };
}

/** The Licence record a generated track gets: the confirmed terms at the time it was made. */
export function musicLicence({ terms, title, jobId }) {
  const used = terms.permitted_uses.map((u) => MUSIC_USES[u]).join("; ");
  const not = terms.excluded_uses.map((u) => MUSIC_EXCLUDED[u]).join("; ");
  return {
    name: `Eleven Music: ${title}`.slice(0, 120),
    type: "ai_generated_music",
    licensor: "ElevenLabs (music generation provider)",
    source: "provider",
    commercial_use: true,
    attribution_required: terms.attribution_required,
    attribution_text: terms.attribution_text,
    territory: terms.territory,
    reference: jobId,
    terms_text: [
      `Made with ElevenLabs' music model on the ${terms.plan} plan, under ${terms.terms_version ?? "its music terms"} (${terms.terms_url}).`,
      `Permitted: ${used}.`,
      not ? `Not permitted: ${not}.` : null,
      terms.attribution_required ? `Credit: ${terms.attribution_text}.` : "No credit is required.",
      `Terms confirmed by ${terms.confirmed_by ?? "an administrator"} on ${String(terms.confirmed_at).slice(0, 10)}.`,
      terms.notes,
    ].filter(Boolean).join(" "),
  };
}

/** The licence record a member downloads for one track: what it is, how it was made, and what it may be used for. */
export function musicLicenceRecord({ asset, licence, generation, workspaceName, issuedAt }) {
  const req = generation?.music_request ?? {};
  return {
    format: "advarix-music-licence/1",
    issued_at: issuedAt,
    track: { title: req.title ?? asset.name, file: asset.name, asset_id: asset.id, sha256: asset.checksum ?? null, seconds: asset.duration_seconds ?? req.seconds ?? null, made_at: asset.created_date ?? null },
    workspace: workspaceName,
    made_with: { provider: asset.provenance?.provider ?? null, model: asset.provenance?.model ?? null, job_id: asset.provenance?.job_id ?? null, approved_by: generation?.approved_by ?? null },
    request: { kind: req.kind ?? null, moods: req.moods ?? [], bpm: req.bpm ?? null, instruments: req.instruments ?? [], vocals: Boolean(req.vocals), lyrics_confirmed_original: req.vocals ? Boolean(req.lyrics_confirmed) : null, prompt_checked: true },
    licence: licence ? {
      id: licence.id, name: licence.name, licensor: licence.licensor, type: licence.type, commercial_use: Boolean(licence.commercial_use),
      territory: licence.territory ?? null, attribution_required: Boolean(licence.attribution_required), attribution_text: licence.attribution_text ?? null,
      expires_at: licence.expires_at ?? null, terms: licence.terms_text,
    } : null,
    notes: [
      "The prompt was checked before the track was made: it names no artist, asks for no one's voice and copies no song.",
      "Keep this record with the file. The SHA-256 fingerprint identifies the exact file it covers.",
    ],
  };
}

/** The same record as plain text. */
export function musicLicenceText(r) {
  const L = r.licence;
  return [
    `MUSIC LICENCE RECORD`,
    ``,
    `Track: ${r.track.title}`,
    `File: ${r.track.file}${r.track.seconds ? ` (${Math.round(r.track.seconds)} s)` : ""}`,
    `SHA-256: ${r.track.sha256 ?? "not recorded"}`,
    `Made: ${r.track.made_at ?? "unknown"} for ${r.workspace}`,
    `Made with: ${r.made_with.provider ?? "unknown"}${r.made_with.model ? ` (${r.made_with.model})` : ""}, job ${r.made_with.job_id ?? "unknown"}${r.made_with.approved_by ? `, approved by ${r.made_with.approved_by}` : ""}`,
    ``,
    L ? `Licence ${L.id}: ${L.name}` : "No licence is recorded for this track.",
    L ? `Licensor: ${L.licensor}` : null,
    L ? `Commercial use: ${L.commercial_use ? "yes" : "no"} · Territory: ${L.territory ?? "not stated"}${L.expires_at ? ` · Expires ${L.expires_at.slice(0, 10)}` : ""}` : null,
    L ? `Credit: ${L.attribution_required ? L.attribution_text : "not required"}` : null,
    L ? `` : null,
    L ? `Terms: ${L.terms}` : null,
    ``,
    ...r.notes,
    ``,
    `Issued ${r.issued_at} by Advarix Studio.`,
    ``,
  ].filter((l) => l !== null).join("\n");
}
