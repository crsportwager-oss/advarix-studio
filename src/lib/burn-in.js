// Burning subtitles into a video (Section 29), in the browser: the video plays into a canvas with each
// caption drawn on it, and the canvas (with the video's sound, or a dub track) is recorded as WebM. It runs
// in real time, because that's how the browser records. captionBox() is plain layout, tested directly.
import { captionAt, wrapCaption } from "./localize-rules.js";

/** Where and how big a caption is drawn: bottom-centred, inside the lower safe area, sized to the frame. */
export function captionBox(lines, width, height) {
  const font = Math.max(14, Math.round(height * 0.045));
  const lineHeight = Math.round(font * 1.3);
  const pad = Math.round(font * 0.35);
  const bottom = Math.round(height * 0.08);
  const y0 = height - bottom - lineHeight * lines.length;
  return { font, lineHeight, pad, lines: lines.map((text, i) => ({ text, x: Math.round(width / 2), y: y0 + i * lineHeight + Math.round(lineHeight * 0.8) })) };
}

function draw(ctx, video, segments, terms, width, height) {
  ctx.drawImage(video, 0, 0, width, height);
  const seg = captionAt(segments, video.currentTime);
  if (!seg) return;
  const box = captionBox(wrapCaption(seg.text, undefined, undefined, terms), width, height);
  ctx.font = `600 ${box.font}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
  ctx.textAlign = "center";
  for (const l of box.lines) {
    const w = ctx.measureText(l.text).width;
    ctx.fillStyle = "rgba(0,0,0,0.72)";
    ctx.fillRect(l.x - w / 2 - box.pad, l.y - box.font - box.pad / 2, w + box.pad * 2, box.lineHeight);
    ctx.fillStyle = "#ffffff";
    ctx.fillText(l.text, l.x, l.y);
  }
}

/**
 * Record the video with captions burned in. audio: optional AudioBuffer (a dub track) to use instead of the
 * video's own sound. Returns a WebM Blob. onProgress(0..1).
 */
export async function burnInSubtitles({ videoUrl, segments, terms = [], audio = null, onProgress = () => {}, signal }) {
  const video = document.createElement("video");
  video.crossOrigin = "anonymous";
  video.src = videoUrl;
  video.muted = Boolean(audio);
  video.playsInline = true;
  await new Promise((ok, fail) => { video.onloadedmetadata = ok; video.onerror = () => fail(new Error("The video couldn't be opened.")); });
  const width = video.videoWidth || 1280, height = video.videoHeight || 720;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  const stream = canvas.captureStream(30);
  const ac = new AudioContext();
  const dest = ac.createMediaStreamDestination();
  if (audio) {
    const src = ac.createBufferSource();
    src.buffer = audio;
    src.connect(dest);
    video.addEventListener("play", () => src.start(0, video.currentTime), { once: true });
  } else {
    ac.createMediaElementSource(video).connect(dest);
  }
  for (const t of dest.stream.getAudioTracks()) stream.addTrack(t);
  const type = ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"].find((t) => MediaRecorder.isTypeSupported(t)) ?? "video/webm";
  const rec = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 6_000_000 });
  const chunks = [];
  rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
  const stopped = new Promise((ok) => { rec.onstop = ok; });
  let frame = 0;
  const tick = () => {
    draw(ctx, video, segments, terms, width, height);
    onProgress(video.duration ? Math.min(1, video.currentTime / video.duration) : 0);
    if (!video.ended && !signal?.aborted) frame = requestAnimationFrame(tick);
  };
  rec.start(1000);
  await video.play();
  tick();
  await new Promise((ok) => { video.onended = ok; signal?.addEventListener("abort", ok, { once: true }); });
  cancelAnimationFrame(frame);
  rec.stop();
  await stopped;
  await ac.close();
  if (signal?.aborted) throw new Error("Stopped.");
  onProgress(1);
  return new Blob(chunks, { type: "video/webm" });
}
