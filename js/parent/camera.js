// The parent portal's QR reading: the live back camera (getUserMedia + jsQR, ~8 decodes a second, torch when the
// camera has one) and a photo of the card (jsQR at a few scales). jsQR (vendor/jsQR.js, a classic script) is loaded
// on first use, so the portal's home and child screens never fetch it.

const LIVE_SIDE = 640;
// A photo is tried at these longest sides (px), largest useful first: a card photographed from afar needs detail, a
// huge phone photo is slow and noisy at full size.
const PHOTO_SIDES = [1600, 1000, 640, 2400];

let jsqrLoading = null;

/**
 * The jsQR function, loading vendor/jsQR.js once.
 * @returns {Promise<Function>}
 */
export function loadJsQR() {
  if (typeof globalThis.jsQR === 'function') return Promise.resolve(globalThis.jsQR);
  if (!jsqrLoading) {
    jsqrLoading = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = new URL('../../vendor/jsQR.js', import.meta.url).href;
      s.async = true;
      s.onload = () => (typeof globalThis.jsQR === 'function' ? resolve(globalThis.jsQR) : reject(new Error('jsQR')));
      s.onerror = () => reject(new Error('jsQR'));
      document.head.append(s);
    }).catch((err) => { jsqrLoading = null; throw err; });
  }
  return jsqrLoading;
}

/**
 * Start the back camera in `video` and call `onText` with every QR text decoded (jsQR on a centred square ≤ 640 px).
 * @param {HTMLVideoElement} video
 * @param {(text: string) => void} onText
 * @param {{fps?: number}} [opts]
 * @returns {Promise<{stop: () => void, hasTorch: boolean, setTorch: (on: boolean) => Promise<void>}>}
 * @throws the getUserMedia error (NotAllowedError, NotFoundError, …), or an error named 'NoCameraApiError' /
 *   'VideoPlayError' / 'NoDecoderError'
 */
export async function startCamera(video, onText, { fps = 8 } = {}) {
  const md = globalThis.navigator?.mediaDevices;
  if (!md || typeof md.getUserMedia !== 'function') throw Object.assign(new Error('no camera API'), { name: 'NoCameraApiError' });
  let jsQR;
  try { jsQR = await loadJsQR(); } catch (err) { throw Object.assign(new Error('no QR decoder'), { name: 'NoDecoderError', cause: err }); }
  const stream = await md.getUserMedia({ audio: false, video: { facingMode: 'environment', width: { ideal: 1280 } } });
  const track = stream.getVideoTracks()[0];
  let stopped = false;
  let raf = 0;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    cancelAnimationFrame(raf);
    for (const t of stream.getTracks()) t.stop();
    try { video.pause(); } catch (_) { /* ignore */ }
    video.srcObject = null;
  };
  try {
    video.muted = true;
    video.playsInline = true;
    video.setAttribute('playsinline', '');
    video.srcObject = stream;
    await video.play();
  } catch (err) {
    stop();
    throw Object.assign(new Error('video playback failed'), { name: 'VideoPlayError', cause: err });
  }

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const decode = () => {
    const vw = video.videoWidth, vh = video.videoHeight;
    if (!vw || !vh) return null;
    const side = Math.min(vw, vh);
    const out = Math.min(side, LIVE_SIDE);
    if (canvas.width !== out) { canvas.width = out; canvas.height = out; }
    ctx.drawImage(video, (vw - side) / 2, (vh - side) / 2, side, side, 0, 0, out, out);
    const code = jsQR(ctx.getImageData(0, 0, out, out).data, out, out, { inversionAttempts: 'dontInvert' });
    return code ? code.data : null;
  };
  const interval = 1000 / fps;
  let last = 0;
  const loop = (t) => {
    if (stopped) return;
    raf = requestAnimationFrame(loop);
    if (t - last < interval || video.readyState < 2) return;
    last = t;
    let text = null;
    try { text = decode(); } catch (_) { text = null; }
    if (text && !stopped) onText(text);
  };
  raf = requestAnimationFrame(loop);

  let caps = {};
  try { caps = track?.getCapabilities?.() || {}; } catch (_) { /* unsupported */ }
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

/**
 * The QR text in a photo (a File or Blob), or null when none is found or the image cannot be read.
 * @param {Blob} file
 * @returns {Promise<string|null>}
 */
export async function decodePhoto(file) {
  const jsQR = await loadJsQR();
  let img;
  try { img = await readImage(file); } catch (_) { return null; }
  const w0 = img.width, h0 = img.height;
  if (!w0 || !h0) return null;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const tried = new Set();
  try {
    for (const side of PHOTO_SIDES) {
      const scale = Math.min(1, side / Math.max(w0, h0));
      const w = Math.max(1, Math.round(w0 * scale)), h = Math.max(1, Math.round(h0 * scale));
      if (tried.has(w)) continue;
      tried.add(w);
      canvas.width = w; canvas.height = h;
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, w, h); // a transparent PNG reads as black otherwise
      ctx.drawImage(img, 0, 0, w, h);
      const code = jsQR(ctx.getImageData(0, 0, w, h).data, w, h, { inversionAttempts: 'attemptBoth' });
      if (code && code.data) return code.data;
    }
    return null;
  } finally {
    img.close?.();
  }
}

/** @param {Blob} file @returns {Promise<ImageBitmap|HTMLImageElement>} */
async function readImage(file) {
  if (typeof createImageBitmap === 'function') {
    try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch (_) { /* fall back */ }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}
