// Scan feedback: short WebAudio beeps + vibration. Never throws (feedback must not break scanning).
//
// Audio unlock: browsers (iOS Safari above all) only let an AudioContext run after it is created or
// resumed inside a user gesture, and suspend/"interrupt" it again after screen lock or a call.
// `installAudioUnlock()` listens (capture phase, on document) for the next gesture and resumes the
// context + plays a silent buffer; it re-arms whenever the context stops running.

const TONES = {
  added: [[880, 0, 0.12]],
  already: [[440, 0, 0.09], [440, 0.14, 0.09]],
  error: [[220, 0, 0.25]],
};
const VIBRATION = { added: 60, already: [40, 60, 40], error: 200 };
const GESTURES = ['pointerup', 'touchend', 'click', 'keydown'];

let ctx = null;
let armed = false;
const watchers = new Set();

const AC = () => window.AudioContext || window.webkitAudioContext || null;

function notify() {
  const running = ctx?.state === 'running';
  if (running) disarm();
  else arm();
  for (const fn of watchers) { try { fn(running); } catch { /* ignore */ } }
}

function getContext() {
  const Ctor = AC();
  if (!Ctor) return null;
  if (!ctx) {
    ctx = new Ctor();
    ctx.addEventListener?.('statechange', notify);
  }
  // 'suspended' (autoplay policy) or 'interrupted' (iOS after lock/call): try to resume every time.
  if (ctx.state !== 'running') ctx.resume?.().then(notify, () => {});
  return ctx;
}

function onGesture() {
  unlockAudio();
}
function arm() {
  if (armed || !AC()) return;
  armed = true;
  for (const t of GESTURES) document.addEventListener(t, onGesture, { capture: true, passive: true });
}
function disarm() {
  if (!armed) return;
  armed = false;
  for (const t of GESTURES) document.removeEventListener(t, onGesture, { capture: true });
}

/**
 * Call inside a user gesture: create/resume the AudioContext and play a silent 1-sample buffer (iOS).
 * @returns {boolean} true when audio is running
 */
export function unlockAudio() {
  try {
    const ac = getContext();
    if (!ac) return false;
    const buf = ac.createBuffer(1, 1, 22050);
    const src = ac.createBufferSource();
    src.buffer = buf;
    src.connect(ac.destination);
    src.start(0);
    if (ac.state === 'running') notify();
    return ac.state === 'running';
  } catch {
    return false;
  }
}

/**
 * Start listening for the next user gesture to unlock audio (idempotent; re-arms after interruptions).
 * @returns {void}
 */
export function installAudioUnlock() {
  if (!(ctx?.state === 'running')) arm();
}

/**
 * True when sound is supported but cannot play yet (needs a tap).
 * @returns {boolean}
 */
export function audioNeedsUnlock() {
  return !!AC() && ctx?.state !== 'running';
}

/**
 * Subscribe to audio running-state changes.
 * @param {(running: boolean) => void} fn
 * @returns {() => void} unsubscribe
 */
export function onAudioStateChange(fn) {
  watchers.add(fn);
  return () => watchers.delete(fn);
}

function beep(ac, freq, start, dur) {
  const t0 = ac.currentTime + start;
  const osc = ac.createOscillator();
  const gain = ac.createGain();
  osc.type = 'sine';
  osc.frequency.value = freq;
  // Short attack/release to avoid clicks.
  gain.gain.setValueAtTime(0.0001, t0);
  gain.gain.exponentialRampToValueAtTime(0.35, t0 + 0.012);
  gain.gain.setValueAtTime(0.35, t0 + Math.max(0.013, dur - 0.03));
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(gain).connect(ac.destination);
  osc.start(t0);
  osc.stop(t0 + dur + 0.02);
}

/**
 * Scan feedback: short beeps (WebAudio) and vibration. Never throws.
 * @param {'added'|'already'|'error'} kind
 * @param {{sound?: boolean, vibrate?: boolean}} [opts]
 * @returns {void}
 */
export function feedback(kind, { sound = true, vibrate = true } = {}) {
  const tones = TONES[kind] || TONES.error;
  if (sound) {
    try {
      const ac = getContext();
      if (ac) for (const [f, s, d] of tones) beep(ac, f, s, d);
    } catch { /* audio unavailable */ }
  }
  if (vibrate) {
    try { navigator.vibrate?.(VIBRATION[kind] ?? VIBRATION.error); } catch { /* not supported */ }
  }
}
