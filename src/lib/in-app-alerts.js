// Sound and vibration while Advarix Studio is open in this browser. Saved in this browser only.
// The chime is made with Web Audio, so there's no sound file to download.

const KEY = "advarix:in-app-alerts";
export const IN_APP_DEFAULTS = { sound: false, vibrate: false };

export function readInAppAlerts() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "null");
    return { sound: saved?.sound === true, vibrate: saved?.vibrate === true };
  } catch {
    return { ...IN_APP_DEFAULTS };
  }
}

export function saveInAppAlerts(next) {
  const clean = { sound: next.sound === true, vibrate: next.vibrate === true };
  try { localStorage.setItem(KEY, JSON.stringify(clean)); } catch { /* private mode: keep it for this visit */ }
  return clean;
}

export const canVibrate = () => typeof navigator !== "undefined" && typeof navigator.vibrate === "function";

let audio = null;
function context() {
  if (typeof window === "undefined") return null;
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return null;
  if (!audio) {
    audio = new Ctx();
    // Browsers only allow sound after the person has interacted with the page.
    const wake = () => audio?.state === "suspended" && audio.resume().catch(() => null);
    window.addEventListener("pointerdown", wake, { passive: true });
    window.addEventListener("keydown", wake);
  }
  return audio;
}

/** A soft two-note chime, about half a second long. */
export function playChime() {
  const ctx = context();
  if (!ctx) return false;
  if (ctx.state === "suspended") ctx.resume().catch(() => null);
  const start = ctx.currentTime + 0.01;
  [[880, 0], [1318.5, 0.12]].forEach(([freq, offset]) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.0001, start + offset);
    gain.gain.exponentialRampToValueAtTime(0.18, start + offset + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + offset + 0.35);
    osc.connect(gain).connect(ctx.destination);
    osc.start(start + offset);
    osc.stop(start + offset + 0.4);
  });
  return true;
}

export function buzz() {
  if (canVibrate()) navigator.vibrate([100, 60, 100]);
}

/**
 * Whether the latest inbox summary has something new since the last one this browser saw.
 * Only unread items count, so snoozed threads (added already read) never alert.
 */
export function newestUnread(items) {
  return (items ?? []).filter((i) => !i.read).reduce((max, i) => (i.lastAt > max ? i.lastAt : max), "");
}
