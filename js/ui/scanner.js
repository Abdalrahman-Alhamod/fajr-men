// Camera QR scanner: getUserMedia + a ~8 fps decode loop (BarcodeDetector when it supports QR, else jsQR).

const MAX_SIDE = 640;

/**
 * Error thrown when the camera API is unavailable (insecure context or old browser); `name` tells which:
 * 'InsecureContextError' | 'NoCameraApiError'.
 */
class CameraUnavailableError extends Error {
  constructor(secure) {
    super(secure ? 'camera API unavailable' : 'insecure context');
    this.name = secure ? 'NoCameraApiError' : 'InsecureContextError';
  }
}

async function nativeDetector() {
  try {
    if (typeof BarcodeDetector === 'undefined') return null;
    const formats = await BarcodeDetector.getSupportedFormats();
    return formats.includes('qr_code') ? new BarcodeDetector({ formats: ['qr_code'] }) : null;
  } catch {
    return null;
  }
}

function jsqrDecoder() {
  if (typeof globalThis.jsQR !== 'function') return null;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  return (video) => {
    const vw = video.videoWidth, vh = video.videoHeight;
    if (!vw || !vh) return null;
    // Centre square crop (the on-screen frame is centred), scaled down to ≤ 640 px.
    const side = Math.min(vw, vh);
    const out = Math.min(side, MAX_SIDE);
    if (canvas.width !== out) { canvas.width = out; canvas.height = out; }
    ctx.drawImage(video, (vw - side) / 2, (vh - side) / 2, side, side, 0, 0, out, out);
    const img = ctx.getImageData(0, 0, out, out);
    const code = globalThis.jsQR(img.data, out, out, { inversionAttempts: 'dontInvert' });
    return code ? code.data : null;
  };
}

/**
 * Start the back camera in `video` and decode QR codes ~`fps` times per second (BarcodeDetector when it
 * supports QR, else jsQR on a centred square ≤ 640 px); each decoded text goes to `onText`.
 * @param {HTMLVideoElement} video
 * @param {(text: string) => void} onText
 * @param {{fps?: number}} [opts]
 * @returns {Promise<{stop: () => void, hasTorch: boolean, setTorch: (on: boolean) => Promise<void>}>}
 * @throws getUserMedia errors (NotAllowedError, NotFoundError, …), CameraUnavailableError, or errors named
 *   VideoPlayError / NoDecoderError
 */
export async function startScanner(video, onText, { fps = 8 } = {}) {
  const md = navigator.mediaDevices;
  if (!md || typeof md.getUserMedia !== 'function') throw new CameraUnavailableError(window.isSecureContext !== false);

  const stream = await md.getUserMedia({ audio: false, video: { facingMode: 'environment', width: { ideal: 1280 } } });
  const track = stream.getVideoTracks()[0];
  let stopped = false;
  let raf = 0;

  const stop = () => {
    if (stopped) return;
    stopped = true;
    cancelAnimationFrame(raf);
    for (const t of stream.getTracks()) t.stop();
    try { video.pause(); } catch { /* ignore */ }
    video.srcObject = null;
  };

  try {
    video.muted = true;
    video.playsInline = true;
    video.setAttribute('playsinline', '');
    video.srcObject = stream;
  } catch (err) {
    stop();
    throw err;
  }
  try {
    await video.play();
  } catch (err) {
    // The camera was granted but the preview would not start (autoplay policy, interrupted, …). Its
    // name can be NotAllowedError too, so give it a distinct name: it is not a permission problem.
    stop();
    throw Object.assign(new Error('video playback failed'), { name: 'VideoPlayError', cause: err });
  }

  let detector = await nativeDetector();
  const fallback = jsqrDecoder();
  if (!detector && !fallback) {
    stop();
    throw Object.assign(new Error('no QR decoder'), { name: 'NoDecoderError' });
  }

  async function decode() {
    if (detector) {
      try {
        const codes = await detector.detect(video);
        return codes.length ? codes[0].rawValue : null;
      } catch (err) {
        if (!fallback) throw err;
        detector = null; // broken native implementation: switch to jsQR for the rest of the session
      }
    }
    return fallback(video);
  }

  const interval = 1000 / fps;
  let last = 0;
  let busy = false;
  const loop = (t) => {
    if (stopped) return;
    raf = requestAnimationFrame(loop);
    if (busy || t - last < interval || video.readyState < 2) return;
    last = t;
    busy = true;
    decode()
      .then((text) => { if (text && !stopped) onText(text); })
      .catch(() => {})
      .finally(() => { busy = false; });
  };
  raf = requestAnimationFrame(loop);

  let caps = {};
  try { caps = track?.getCapabilities?.() || {}; } catch { /* unsupported */ }
  const hasTorch = !!caps.torch;

  return {
    stop,
    hasTorch,
    async setTorch(on) {
      if (!hasTorch || stopped) return;
      await track.applyConstraints({ advanced: [{ torch: !!on }] });
    },
  };
}
