// Exporting language variants (Section 29): from one project, a ZIP with each language's subtitles (SRT
// and VTT), its dub track (WAV and/or MP3, built from the dubbed lines on the original timeline and
// normalized like the audio studio's exports), optionally mixed over the original sound, and a manifest.
// Plain JavaScript, run in the browser after the server hands over the checked variants, and in the tests.
import { normalize, renderMix } from "./audio-engine.js";
import { encodeMp3, encodeWav, zipFiles } from "./audio-files.js";
import { LANGUAGES, dubTracks, variantSegments, variantStatus, toSrt, toVtt } from "./localize-rules.js";

const safe = (s) => String(s).replace(/[^\p{L}\p{N} _-]+/gu, "").trim().replace(/\s+/g, "-").slice(0, 60) || "project";

/**
 * loc: the localization; langs: languages to export; buffers: Map(asset_id → decoded audio) holding the
 * dubbed clips (and the original, under `original`, if it's to be kept underneath); prepared: the server's
 * answer ({ seconds, terms, target, at, workspaceName, exportedBy, consents }).
 */
export function buildLanguageExport({ loc, langs, buffers, prepared, formats = ["wav"], Mp3Encoder = null, keepOriginalDb = null, sampleRate = 48_000 }) {
  if (formats.includes("mp3") && !Mp3Encoder) throw new Error("The MP3 encoder isn't loaded.");
  const base = safe(loc.title);
  const files = [];
  const add = (name, data) => { files.push({ name, data }); return name; };
  const manifest = {
    format: "advarix-language-variants/1", project: loc.project_id, title: loc.title, exported_at: prepared.at, exported_by: prepared.exportedBy, workspace: prepared.workspaceName,
    source: { language: loc.source_language, label: LANGUAGES[loc.source_language]?.label ?? loc.source_language, files: [] },
    glossary: prepared.terms, speakers: (loc.speakers ?? []).map((s) => ({ id: s.id, name: s.name, consent_id: s.consent_id ?? null })), variants: [],
  };
  const src = (loc.segments ?? []).filter((s) => s.text);
  manifest.source.files.push(add(`${loc.source_language}/${base}-${loc.source_language}.srt`, toSrt(src, { terms: prepared.terms })), add(`${loc.source_language}/${base}-${loc.source_language}.vtt`, toVtt(src, { language: loc.source_language, terms: prepared.terms })));

  for (const lang of langs) {
    const st = variantStatus(loc, lang, prepared.terms);
    if (!st.subtitlesReady) throw new Error(`${st.label} isn't ready: ${st.translated < st.total ? `${st.total - st.translated} lines aren't translated` : `${st.waiting + st.sourceWaiting} flagged lines are waiting for review`}.`);
    const segs = variantSegments(loc, lang);
    const v = loc.variants[lang];
    const entry = { language: lang, label: st.label, lines: segs.length, corrected: (v.lines ?? []).filter((l) => l.edited).length, reviewed: (v.lines ?? []).filter((l) => l.reviewed).length, files: [], dub: null };
    entry.files.push(add(`${lang}/${base}-${lang}.srt`, toSrt(segs, { terms: prepared.terms })), add(`${lang}/${base}-${lang}.vtt`, toVtt(segs, { language: lang, terms: prepared.terms })));
    if (st.dubReady) {
      const tracks = dubTracks(loc, lang);
      const dub = normalize(renderMix({ tracks, buffers, seconds: prepared.seconds, sampleRate }), prepared.target);
      const info = { INAM: `${loc.title} (${st.label} dub)`, ICMT: `Dubbed in ${st.label}. Voices: ${voicesLine(loc, lang)}`, ISFT: "Advarix Studio", ICRD: prepared.at.slice(0, 10) };
      const enc = (ch, fmt) => (fmt === "wav" ? encodeWav(ch, sampleRate, { bits: 24, info }) : encodeMp3(ch, sampleRate, { Mp3Encoder, kbps: 192, tag: { title: info.INAM, comment: info.ICMT, software: "Advarix Studio" } }));
      const dubFiles = formats.map((fmt) => add(`${lang}/${base}-${lang}-dub.${fmt}`, enc(dub.mix, fmt)));
      if (keepOriginalDb != null && buffers.has("original")) {
        const mixed = normalize(renderMix({
          tracks: [...tracks, { id: "original", asset_id: "original", name: "Original", kind: "ambience", start: 0, trim_in: 0, trim_out: null, gain_db: keepOriginalDb, pan: 0, fade_in: 0, fade_out: 0, mute: false, solo: false, cleanup: false }],
          buffers, seconds: prepared.seconds, sampleRate,
        }), prepared.target);
        formats.forEach((fmt) => dubFiles.push(add(`${lang}/${base}-${lang}-dub-over-original.${fmt}`, enc(mixed.mix, fmt))));
      }
      entry.files.push(...dubFiles);
      entry.dub = { files: dubFiles, lines: st.dubbed, loudness: dub.loudness, voices: dubVoices(loc, lang) };
    }
    manifest.variants.push(entry);
  }
  add("manifest.json", `${JSON.stringify(manifest, null, 2)}\n`);
  return { zip: zipFiles(files, new Date(prepared.at)), filename: `${base}-languages.zip`, manifest, files };
}

function dubVoices(loc, lang) {
  const voices = loc.variants?.[lang]?.dub?.voices ?? {};
  return (loc.speakers ?? []).map((s) => {
    const v = voices[s.id] ?? {};
    return v.type === "preserved" ? { speaker: s.name, voice: "their own voice (preserved)", consent_id: s.consent_id } : { speaker: s.name, voice: v.name ?? v.voice_id ?? "stock voice", consent_id: null };
  });
}
const voicesLine = (loc, lang) => dubVoices(loc, lang).map((v) => `${v.speaker}: ${v.voice}${v.consent_id ? ` (consent ${v.consent_id})` : ""}`).join("; ");
