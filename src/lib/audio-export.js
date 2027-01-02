// One export of a mix (Section 27): the full mix and a stem per audible track, as WAV and/or MP3, all
// normalized together to the chosen target, with rights.json and CREDITS.txt, in one ZIP. Plain
// JavaScript: the Audio tab runs it in the browser after the server has checked every track's rights
// (prepareAudioExport), and the tests run it on synthetic audio.
import { encodeMp3, encodeWav, zipFiles } from "./audio-files.js";
import { normalize, renderMix } from "./audio-engine.js";
import { audibleTracks, exportBaseName, rightsLine, rightsManifest, stemName } from "./audio-rules.js";

/**
 * mix: the saved mix; buffers: Map(asset_id → decoded audio); prepared: prepareAudioExport's answer
 * ({ rights, target, seconds, workspaceName, exportedBy, at }); formats: ["wav", "mp3"].
 */
export function buildAudioExport({ mix, buffers, prepared, formats = ["wav", "mp3"], Mp3Encoder = null, sampleRate = 48_000 }) {
  if (formats.includes("mp3") && !Mp3Encoder) throw new Error("The MP3 encoder isn't loaded.");
  const rendered = normalize(renderMix({ tracks: mix.tracks, buffers, seconds: prepared.seconds, sampleRate }), prepared.target);
  const tracks = audibleTracks(mix.tracks);
  const credits = [...new Set(tracks.map((t) => prepared.rights[t.id]?.attribution).filter(Boolean))].join("; ");
  const summary = tracks.map((t) => rightsLine(t, prepared.rights[t.id])).join(" | ");
  const software = "Advarix Studio";
  const base = exportBaseName(mix);
  const files = { mix: [], stems: {} };
  const out = [];
  const add = (name, data) => { out.push({ name, data }); return name; };
  const encode = (channels, fmt, { title, comment }) => (fmt === "wav"
    ? encodeWav(channels, sampleRate, { bits: 24, info: { INAM: title, ICMT: comment, ICOP: credits, ISFT: software, ICRD: prepared.at.slice(0, 10) } })
    : encodeMp3(channels, sampleRate, { Mp3Encoder, kbps: 192, tag: { title, copyright: credits, software, comment } }));

  for (const fmt of formats) files.mix.push(add(`${base}-mix.${fmt}`, encode(rendered.mix, fmt, { title: `${mix.title} (full mix)`, comment: `Sources: ${summary}` })));
  tracks.forEach((t, i) => {
    const stem = rendered.stems.find((s) => s.track_id === t.id);
    files.stems[t.id] = formats.map((fmt) => add(stemName(t, i, fmt), encode(stem.channels, fmt, { title: `${mix.title}: ${t.name} (stem)`, comment: `Source: ${rightsLine(t, prepared.rights[t.id])}` })));
  });
  const manifest = rightsManifest({ mix, workspaceName: prepared.workspaceName, exportedBy: prepared.exportedBy, at: prepared.at, target: prepared.target, loudness: rendered.loudness, rights: prepared.rights, files });
  add("rights.json", `${JSON.stringify(manifest, null, 2)}\n`);
  add("CREDITS.txt", [`${mix.title}`, `Exported ${prepared.at} from Advarix Studio.`, "", "Tracks and their rights:", ...tracks.map((t) => `- ${rightsLine(t, prepared.rights[t.id])}`), "", credits ? `Credits to show: ${credits}` : "No credits are required by the licences recorded.", ""].join("\n"));
  return { zip: zipFiles(out, new Date(prepared.at)), filename: `${base}-audio.zip`, manifest, loudness: rendered.loudness, rendered };
}
