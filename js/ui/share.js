// Share a generated file through the system share sheet (phones), or download it (desktop / fallback).

import { zipParts, crc32, uniqueNames } from '../core/zip.js';

/**
 * Filesystem-friendly name from an Arabic label: spaces → '-', path/reserved, control, zero-width and bidi
 * control characters dropped (a name from a QR code must not reorder or hide parts of the file name).
 * @param {unknown} text
 * @returns {string}
 */
export function fileSafe(text) {
  return String(text ?? '')
    .replace(/[\\/:*?"<>|\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]+/g, '')
    .trim()
    .replace(/\s+/g, '-');
}

/**
 * Start a download of `blob`. The object URL is released after 30 s, plus 1 s per MB (at most 5 minutes).
 * @param {Blob} blob
 * @param {string} filename
 * @returns {void}
 */
export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  a.style.display = 'none';
  document.body.append(a);
  a.click();
  a.remove();
  // Give the browser time to start (and read) the download before releasing the blob.
  setTimeout(() => URL.revokeObjectURL(url), Math.min(300000, 30000 + Math.round((blob.size || 0) / 1048576) * 1000));
}

/**
 * Share a file through the system share sheet when the platform can, else download it. 'downloaded' only
 * means the download started; false = the user cancelled the sheet (silent). Any other share failure (e.g.
 * lost user activation) falls back to a download. JSON refused by the platform is retried as text/plain.
 * @param {Blob} blob
 * @param {string} filename
 * @param {string} [title]
 * @returns {Promise<'shared'|'downloaded'|false>}
 */
export async function shareOrDownload(blob, filename, title = '') {
  const type = blob.type || 'application/octet-stream';
  const types = type === 'application/json' ? [type, 'text/plain'] : [type];
  let file = null;
  if (navigator.share && navigator.canShare) {
    for (const t of types) {
      let f = null;
      try { f = new File([blob], filename, { type: t }); } catch { f = null; }
      let ok = false;
      try { ok = !!(f && navigator.canShare({ files: [f] })); } catch { ok = false; }
      if (ok) { file = f; break; }
    }
  }
  if (file) {
    try {
      await navigator.share({ files: [file], title });
      return 'shared';
    } catch (err) {
      if (err && err.name === 'AbortError') return false;
    }
  }
  downloadBlob(blob, filename);
  return 'downloaded';
}

/** More files than this are downloaded as one ZIP instead of one by one (browsers ask before many downloads). */
export const MAX_SEPARATE_DOWNLOADS = 10;

/**
 * Download several files: one by one up to MAX_SEPARATE_DOWNLOADS, else packed in one store-only ZIP `zipName`.
 * @param {File[]} files
 * @param {string} zipName
 * @returns {Promise<'files'|'zip'>}
 */
export async function downloadFiles(files, zipName) {
  if (files.length <= MAX_SEPARATE_DOWNLOADS) {
    for (const f of files) downloadBlob(f, f.name || 'file');
    return 'files';
  }
  const names = uniqueNames(files.map((f, i) => f.name || `file-${i + 1}`));
  const entries = await Promise.all(files.map(async (f, i) => {
    const bytes = new Uint8Array(await f.arrayBuffer());
    return { name: names[i], data: f, crc: crc32(bytes), size: bytes.length };
  }));
  downloadBlob(new Blob(zipParts(entries), { type: 'application/zip' }), zipName);
  return 'zip';
}

/**
 * Share several files at once through the system share sheet (phones: e.g. a WhatsApp album), else download
 * them (see downloadFiles). Same results as shareOrDownload.
 * @param {File[]} files
 * @param {{title?: string, zipName?: string}} [opts]
 * @returns {Promise<'shared'|'downloaded'|false>}
 */
export async function shareFiles(files, { title = '', zipName = 'files.zip' } = {}) {
  let ok = false;
  try { ok = !!(navigator.share && navigator.canShare && navigator.canShare({ files })); } catch { ok = false; }
  if (ok) {
    try {
      await navigator.share({ files, title });
      return 'shared';
    } catch (err) {
      if (err && err.name === 'AbortError') return false;
    }
  }
  await downloadFiles(files, zipName);
  return 'downloaded';
}

/**
 * Keeps the PNG of the current view ready so tapping "share" opens the share sheet while the tap still
 * counts as a user gesture (rendering can take a moment on phones). set(spec|null) — new content,
 * pre-rendered after `delay` ms; share(button) — share/download the (cached) image, aria-busy meanwhile;
 * run(button, fn) — same but hands the image to fn(blob, spec) (e.g. WhatsApp: image + text); dispose().
 * Renders are serialized; a queued render whose content went stale is skipped.
 * @param {{delay?: number, onError?: (err: unknown) => void}} [opts]
 * @returns {{set: (spec: {render: () => Promise<Blob>, filename: string, title: string}|null) => void,
 *   share: (button?: HTMLElement) => Promise<void>, run: (button: HTMLElement|null, fn: (blob: Blob, spec: any) => any) => Promise<void>,
 *   dispose: () => void}}
 */
export function createImageShare({ delay = 600, onError = () => {} } = {}) {
  let spec = null, job = null, timer = 0, inflight = null, busy = false;
  const STALE = 'stale-board';
  const start = (s) => {
    const p = (inflight ? inflight.catch(() => {}) : Promise.resolve()).then(() => {
      if (spec !== s) throw new Error(STALE);
      return s.render();
    });
    inflight = p;
    p.catch(() => { if (job === p) job = null; }).finally(() => { if (inflight === p) inflight = null; });
    return p;
  };
  async function run(button, fn) {
    if (!spec || busy) return;
    const s = spec;
    clearTimeout(timer);
    if (!job) job = start(s);
    const p = job;
    busy = true;
    button?.setAttribute('aria-busy', 'true');
    try {
      const blob = await p;
      if (spec !== s) return;
      await fn(blob, s);
    } catch (err) {
      if (err?.message !== STALE) onError(err);
    } finally {
      busy = false;
      button?.removeAttribute('aria-busy');
    }
  }
  return {
    set(next) {
      spec = next || null;
      job = null;
      clearTimeout(timer);
      if (spec) {
        const s = spec;
        timer = setTimeout(() => { if (spec === s && !job) job = start(s); }, delay);
      }
    },
    share(button) {
      return run(button, (blob, s) => shareOrDownload(blob, s.filename, s.title));
    },
    run,
    dispose() { clearTimeout(timer); spec = null; job = null; },
  };
}
