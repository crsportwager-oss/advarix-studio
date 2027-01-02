// The audio studio's mixing engine (Section 27), in plain JavaScript so the browser and the tests run the
// same code. The browser decodes each file (Web Audio's decodeAudioData, at 48 kHz); everything after
// that happens here: placing, trimming, gain, pan, fades and clean-up for each track, the stems and the
// mix from the same timeline (so the stems add up to the mix), loudness measured to ITU-R BS.1770-4
// (K-weighting, 400 ms blocks with 75% overlap, absolute and relative gates), true peak from 4× oversampling,
// and one normalization gain applied to the mix and every stem alike.
import { audibleTracks } from "./audio-rules.js";

const dbToGain = (db) => 10 ** (db / 20);
export const gainToDb = (g) => (g > 0 ? 20 * Math.log10(g) : -Infinity);

// --- Filters --------------------------------------------------------------------------------------

/** BS.1770 K-weighting for any sample rate: a high shelf, then a high pass (the standard's two stages). */
export function kWeighting(fs) {
  let K = Math.tan((Math.PI * 1681.974450955533) / fs);
  const Vh = 10 ** (3.999843853973347 / 20);
  const Vb = Vh ** 0.4996667741545416;
  let Q = 0.7071752369554196;
  let a0 = 1 + K / Q + K * K;
  const shelf = { b: [(Vh + (Vb * K) / Q + K * K) / a0, (2 * (K * K - Vh)) / a0, (Vh - (Vb * K) / Q + K * K) / a0], a: [(2 * (K * K - 1)) / a0, (1 - K / Q + K * K) / a0] };
  K = Math.tan((Math.PI * 38.13547087602444) / fs);
  Q = 0.5003270373238773;
  a0 = 1 + K / Q + K * K;
  const highpass = { b: [1, -2, 1], a: [(2 * (K * K - 1)) / a0, (1 - K / Q + K * K) / a0] };
  return [shelf, highpass];
}
/** A second-order high pass (RBJ cookbook), for clean-up. */
export function highpass(fs, f0 = 80, Q = Math.SQRT1_2) {
  const w = (2 * Math.PI * f0) / fs;
  const alpha = Math.sin(w) / (2 * Q);
  const c = Math.cos(w);
  const a0 = 1 + alpha;
  return { b: [(1 + c) / 2 / a0, -(1 + c) / a0, (1 + c) / 2 / a0], a: [(-2 * c) / a0, (1 - alpha) / a0] };
}
function biquad(x, { b, a }) {
  const y = new Float32Array(x.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = b[0] * x[i] + b[1] * x1 + b[2] * x2 - a[0] * y1 - a[1] * y2;
    x2 = x1; x1 = x[i]; y2 = y1; y1 = v;
    y[i] = v;
  }
  return y;
}
/** A gentle noise gate: below -50 dBFS (after 5 ms attack, 120 ms release) the level drops by 20 dB. */
function gate(x, fs, { threshold = -50, floor = -20 } = {}) {
  const th = dbToGain(threshold);
  const low = dbToGain(floor);
  const att = Math.exp(-1 / (0.005 * fs));
  const rel = Math.exp(-1 / (0.12 * fs));
  let env = 0, g = 1;
  const y = new Float32Array(x.length);
  for (let i = 0; i < x.length; i++) {
    const v = Math.abs(x[i]);
    env = v > env ? att * env + (1 - att) * v : rel * env + (1 - rel) * v;
    const want = env >= th ? 1 : low;
    g = want > g ? att * g + (1 - att) * want : rel * g + (1 - rel) * want;
    y[i] = x[i] * g;
  }
  return y;
}

// --- Measuring ------------------------------------------------------------------------------------

/**
 * Integrated loudness (LUFS) of stereo or mono audio, per ITU-R BS.1770-4. Returns -Infinity for silence.
 * Also returns the blocks' loudness, for tests and a meter.
 */
export function integratedLoudness(channels, fs) {
  const stages = kWeighting(fs);
  const weighted = channels.slice(0, 2).map((ch) => stages.reduce((x, s) => biquad(x, s), ch));
  const block = Math.round(0.4 * fs);
  const step = Math.round(0.1 * fs);
  const n = weighted[0]?.length ?? 0;
  const powers = [];
  for (let start = 0; start + block <= n; start += step) {
    let z = 0;
    for (const ch of weighted) {
      let s = 0;
      for (let i = start; i < start + block; i++) s += ch[i] * ch[i];
      z += s / block;
    }
    powers.push(z);
  }
  const lk = (z) => -0.691 + 10 * Math.log10(z);
  const abs = powers.filter((z) => z > 0 && lk(z) > -70);
  if (!abs.length) return { lufs: -Infinity, blocks: powers.length };
  const relGate = lk(abs.reduce((a, b) => a + b, 0) / abs.length) - 10;
  const rel = abs.filter((z) => lk(z) > relGate);
  return { lufs: lk(rel.reduce((a, b) => a + b, 0) / rel.length), blocks: powers.length };
}

// 4× oversampling interpolator: a Hann-windowed sinc, 12 taps per phase.
const TAPS = 12;
const PHASES = (() => {
  const out = [];
  for (let p = 1; p < 4; p++) {
    const frac = p / 4;
    const h = [];
    for (let k = -TAPS / 2 + 1; k <= TAPS / 2; k++) {
      const t = k - frac;
      const sinc = t === 0 ? 1 : Math.sin(Math.PI * t) / (Math.PI * t);
      const w = 0.5 + 0.5 * Math.cos((Math.PI * t) / (TAPS / 2 + 1));
      h.push(sinc * w);
    }
    const sum = h.reduce((a, b) => a + b, 0);
    out.push(h.map((x) => x / sum));
  }
  return out;
})();
/** True peak (dBTP): the highest level between samples as well as on them, by 4× oversampling. */
const H_SUM = Math.max(...PHASES.map((h) => h.reduce((a, b) => a + Math.abs(b), 0)));
export function truePeak(channels) {
  let peak = 0;
  for (const x of channels) {
    for (let i = 0; i < x.length; i++) {
      const v = Math.abs(x[i]);
      if (v > peak) peak = v;
      // Skip where no value between these samples could beat the peak so far.
      let near = 0;
      for (let k = -TAPS / 2 + 1; k <= TAPS / 2; k++) { const a = Math.abs(x[i + k] ?? 0); if (a > near) near = a; }
      if (near * H_SUM <= peak) continue;
      for (const h of PHASES) {
        let s = 0;
        for (let k = 0; k < TAPS; k++) {
          const j = i + k - TAPS / 2 + 1;
          if (j >= 0 && j < x.length) s += h[k] * x[j];
        }
        const a = Math.abs(s);
        if (a > peak) peak = a;
      }
    }
  }
  return gainToDb(peak);
}

// --- Rendering ------------------------------------------------------------------------------------

/** A decoded file at the mix's rate (linear resampling if it differs), as one or two channels. */
function atRate(buf, fs) {
  const chans = buf.channels.slice(0, 2);
  if (buf.sampleRate === fs) return chans;
  const ratio = buf.sampleRate / fs;
  return chans.map((x) => {
    const y = new Float32Array(Math.floor(x.length / ratio));
    for (let i = 0; i < y.length; i++) {
      const p = i * ratio;
      const j = Math.floor(p);
      const f = p - j;
      y[i] = (x[j] ?? 0) * (1 - f) + (x[j + 1] ?? x[j] ?? 0) * f;
    }
    return y;
  });
}

/**
 * Render each audible track as a stereo stem on the mix's timeline, and the mix as their sum.
 * buffers: Map(asset_id → { sampleRate, channels: Float32Array[] }).
 */
export function renderMix({ tracks, buffers, seconds, sampleRate = 48_000 }) {
  const frames = Math.max(1, Math.round(seconds * sampleRate));
  const stems = [];
  for (const t of audibleTracks(tracks)) {
    const buf = buffers.get(t.asset_id);
    const L = new Float32Array(frames);
    const R = new Float32Array(frames);
    if (buf) {
      let src = atRate(buf, sampleRate);
      if (t.cleanup) src = src.map((x) => gate(biquad(x, highpass(sampleRate)), sampleRate));
      const from = Math.round(t.trim_in * sampleRate);
      const to = Math.min(src[0].length, t.trim_out == null ? src[0].length : Math.round(t.trim_out * sampleRate));
      const at = Math.round(t.start * sampleRate);
      const len = Math.max(0, Math.min(to - from, frames - at));
      const g = dbToGain(t.gain_db);
      // Equal-power pan for mono; balance for stereo.
      const angle = ((t.pan + 1) * Math.PI) / 4;
      const mono = src.length === 1;
      const gl = mono ? Math.cos(angle) * Math.SQRT2 : Math.min(1, 1 - t.pan);
      const gr = mono ? Math.sin(angle) * Math.SQRT2 : Math.min(1, 1 + t.pan);
      const fi = Math.round(t.fade_in * sampleRate);
      const fo = Math.round(t.fade_out * sampleRate);
      for (let i = 0; i < len; i++) {
        let env = g;
        if (fi && i < fi) env *= i / fi;
        if (fo && i >= len - fo) env *= (len - i) / fo;
        L[at + i] = src[0][from + i] * env * gl;
        R[at + i] = (mono ? src[0][from + i] : src[1][from + i]) * env * gr;
      }
    }
    stems.push({ track_id: t.id, channels: [L, R] });
  }
  const mix = [new Float32Array(frames), new Float32Array(frames)];
  for (const s of stems) for (let c = 0; c < 2; c++) for (let i = 0; i < frames; i++) mix[c][i] += s.channels[c][i];
  return { frames, sampleRate, stems, mix };
}

/**
 * Bring the mix to the target loudness with one gain, lowered if needed so the true peak stays under the
 * ceiling, and apply the same gain to every stem so the stems still add up to the mix.
 */
export function normalize(rendered, target) {
  const { mix, stems, sampleRate, frames } = rendered;
  const measured = integratedLoudness(mix, sampleRate).lufs;
  const peak = truePeak(mix);
  const report = { seconds: frames / sampleRate, measured: Number.isFinite(measured) ? round1(measured) : null, peak: Number.isFinite(peak) ? round1(peak) : null };
  if (target?.lufs == null || !Number.isFinite(measured)) {
    return { ...rendered, loudness: { ...report, gainDb: 0, finalLufs: report.measured, finalTruePeak: report.peak, heldBack: false, clipped: peak > 0 } };
  }
  let gainDb = target.lufs - measured;
  let heldBack = false;
  if (Number.isFinite(peak) && peak + gainDb > target.truePeak) { gainDb = target.truePeak - peak; heldBack = true; }
  const g = dbToGain(gainDb);
  const scale = (chs) => chs.map((x) => x.map((v) => v * g));
  return {
    ...rendered,
    mix: scale(mix),
    stems: stems.map((s) => ({ ...s, channels: scale(s.channels) })),
    loudness: { ...report, gainDb: round1(gainDb), finalLufs: round1(measured + gainDb), finalTruePeak: Number.isFinite(peak) ? round1(peak + gainDb) : null, heldBack, clipped: false },
  };
}
const round1 = (n) => Math.round(n * 10) / 10;
