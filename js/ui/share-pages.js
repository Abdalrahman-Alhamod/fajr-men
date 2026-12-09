// «مشاركة» dialog of the honor boards and the daily report: the board is rendered as pages of at most N students
// (Settings → «عدد الطلاب في كل صورة», adjustable here too and remembered), previewed as thumbnails, then sent
// all at once: «إرسال عبر واتساب» (the images + the text summary as caption), «مشاركة الصور» (share sheet; a
// WhatsApp album) or «إرسال كملف PDF» (one A4 page per image; WhatsApp sends documents uncompressed).
// The images are rendered before the buttons are enabled, so a tap opens the share sheet while it still counts as a
// user gesture; the dialog shows small JPEG previews made while each page was on its canvas (the full PNGs are
// never decoded again). One share call carries at most 10 files / 50 MB: more pages go out in batches, each on its
// own tap («إرسال الدفعة ١ من ٢»), and the PDF is suggested. The PDF is built on its first tap; if the gesture may
// have expired meanwhile (or the browser cannot tell), the button asks for a second tap. Closing the dialog or
// changing the count cancels any render in progress.

import { h, icon, modal, toast } from './dom.js';
import { renderBoardPages, RenderCancelled } from './board-pages.js';
import { shareFiles, shareOrDownload } from './share.js';
import { shareToWhatsApp } from './whatsapp-share.js';
import { announceSettings } from './backup-flow.js';
import { saveSettings } from '../data/repo.js';
import { buildPdf } from '../core/pdf.js';
import { PER_IMAGE, cleanPerImage, pageFileName, shareBatches } from '../core/pages.js';
import { toArabicDigits, countLabel } from '../core/format.js';
import { isScanner } from './sync-gate.js';

const IMAGES = { one: 'صورة واحدة', two: 'صورتين', few: 'صور', many: 'صورة' }; // after «في»
const STUDENTS = { one: 'طالب واحد', two: 'طالبان', few: 'طلاب', many: 'طالباً' };
const PDF_SCALE = 2; // 2160 px wide pages: ≥ 280 dpi across the A4 width
const THUMB_W = 216; // preview width (px), shown at 108 CSS px

/**
 * Stepper + slider for «عدد الطلاب في كل صورة» (5–40), shared by this dialog and Settings.
 * @param {{value: number, onChange: (n: number) => void, id?: string}} opts
 * @returns {{el: HTMLElement, set: (n: number) => void, value: () => number}}
 */
export function perImageControl({ value, onChange, id = `per-image-${Math.random().toString(36).slice(2)}` }) {
  let n = cleanPerImage(value);
  const out = h('output', { class: 'per-image-value num', for: id });
  const range = h('input', {
    type: 'range', class: 'per-image-range', id, min: String(PER_IMAGE.min), max: String(PER_IMAGE.max), step: '1',
    value: String(n), 'data-per-image': '', 'aria-label': 'عدد الطلاب في كل صورة',
  });
  const minus = h('button', { type: 'button', class: 'btn btn-icon btn-ghost per-image-step', 'aria-label': 'إنقاص العدد', 'data-step': '-1' }, icon('minus', 20));
  const plus = h('button', { type: 'button', class: 'btn btn-icon btn-ghost per-image-step', 'aria-label': 'زيادة العدد', 'data-step': '1' }, icon('plus', 20));
  const paint = () => {
    out.textContent = toArabicDigits(n);
    range.value = String(n);
    range.setAttribute('aria-valuetext', countLabel(n, STUDENTS));
    minus.disabled = n <= PER_IMAGE.min;
    plus.disabled = n >= PER_IMAGE.max;
  };
  const set = (v, notify = true) => {
    const next = cleanPerImage(v);
    if (next === n) return;
    n = next;
    paint();
    if (notify) onChange(n);
  };
  range.addEventListener('input', () => set(Number(range.value)));
  minus.addEventListener('click', () => set(n - 1));
  plus.addEventListener('click', () => set(n + 1));
  paint();
  // RTL: the range's minimum is on the right, so «−» sits on the right and «+» on the left, like the slider.
  const el = h('div', { class: 'per-image' },
    h('div', { class: 'per-image-head' }, h('label', { class: 'field-label', for: id }, 'عدد الطلاب في كل صورة'), out),
    h('div', { class: 'per-image-row' }, minus, range, plus));
  return { el, set: (v) => set(v, false), value: () => n };
}

/**
 * Open the share dialog.
 * @param {{board: object, filename: string, title: string, waText?: string, perPage: number,
 *   heading?: string, initial?: 'wa'|'images', onPerPage?: (n: number) => void}} spec
 *   board: renderBoardPages options without perPage; filename: base PNG name («….png»; pages get «-2-من-3»)
 * @returns {Promise<void>} when the dialog closes
 */
export function openSharePages(spec) {
  let perPage = cleanPerImage(spec.perPage);
  let gen = 0; // every render (images or PDF) belongs to one generation; a newer one cancels it
  let closed = false;
  let pages = null; // {perPage, files: File[], batches: number[][]}
  let pdf = null; // {perPage, file: File}
  let urls = [];
  let saveTimer = 0;
  let busy = false;
  let first = true;
  const sent = { wa: 0, images: 0 }; // batches already sent per button
  const count = Array.isArray(spec.board?.entries) ? spec.board.entries.length : 0;
  const zipName = spec.filename.replace(/\.png$/i, '') + '.zip';
  const cancelledFor = (my) => () => closed || my !== gen;

  const status = h('p', { class: 'share-pages-status', 'aria-live': 'polite', 'data-share-status': '' });
  const batchNote = h('p', { class: 'notice share-pages-batches', hidden: true, 'data-share-batches': '' });
  const thumbs = h('ol', { class: 'share-pages-thumbs', 'aria-label': 'معاينة الصور' });
  const waLabel = h('span', null, 'إرسال عبر واتساب');
  const imgLabel = h('span', null, 'مشاركة الصور');
  const waBtn = h('button', { type: 'button', class: 'btn btn-wa', 'data-action': 'send-wa' }, icon('whatsapp'), waLabel);
  const imgBtn = h('button', { type: 'button', class: 'btn btn-primary', 'data-action': 'send-images' }, icon('share'), imgLabel);
  const pdfLabel = h('span', null, 'إرسال كملف PDF');
  const pdfBtn = h('button', { type: 'button', class: 'btn', 'data-action': 'send-pdf' }, icon('doc', 20), pdfLabel);
  const control = perImageControl({ value: perPage, onChange: (n) => { perPage = n; schedule(); persist(n); } });
  const hint = h('p', { class: 'field-hint' }, 'صور أقل طولاً تبقى أسماؤها واضحة بعد ضغط واتساب. قد تحمل الصورة عدداً أقل إذا طالت الأسماء.');

  function setReady(on) {
    for (const b of [waBtn, imgBtn, pdfBtn]) {
      b.disabled = !on;
      if (on) b.removeAttribute('aria-busy'); else b.setAttribute('aria-busy', 'true');
    }
  }

  // One share call per batch when the platform shares files; downloads (desktop) take everything at once.
  const canShareFiles = () => {
    try { return !!(navigator.share && navigator.canShare && pages && navigator.canShare({ files: pages.files.slice(0, 1) })); } catch { return false; }
  };
  const batchesOf = () => (canShareFiles() ? pages.batches : [pages.files.map((_, i) => i)]);
  function paintLabels() {
    const n = pages ? batchesOf().length : 1;
    const label = (key, base) => (n > 1 ? `${base} — الدفعة ${toArabicDigits(Math.min(sent[key], n - 1) + 1)} من ${toArabicDigits(n)}` : base);
    waLabel.textContent = label('wa', 'إرسال عبر واتساب');
    imgLabel.textContent = label('images', 'مشاركة الصور');
    batchNote.hidden = n <= 1;
    if (n > 1) batchNote.textContent = `الصور كثيرة فتُرسل على ${toArabicDigits(n)} دفعات، كل دفعة بضغطة. أو أرسلها كلها في ملف PDF واحد.`;
  }

  function persist(n) {
    clearTimeout(saveTimer);
    if (isScanner()) return; // a synced setting: a scanner uses the number for this share only
    saveTimer = setTimeout(async () => {
      try {
        const next = await saveSettings({ studentsPerImage: n });
        announceSettings(next);
        spec.onPerPage?.(next.studentsPerImage);
      } catch (err) {
        if (err?.code !== 'scanner_only') console.error(err); // made a scanner meanwhile: for this share only
      }
    }, 400);
  }

  let renderTimer = 0;
  function schedule() {
    clearTimeout(renderTimer);
    gen++; // cancels a render in progress
    setReady(false);
    renderTimer = setTimeout(render, 250);
  }

  function dropThumbs() {
    for (const u of urls) URL.revokeObjectURL(u);
    urls = [];
  }

  async function render() {
    const my = ++gen;
    const want = perPage;
    pages = null; pdf = null;
    sent.wa = sent.images = 0;
    pdfLabel.textContent = 'إرسال كملف PDF';
    setReady(false);
    status.textContent = 'جارٍ تجهيز الصور…';
    try {
      // JPEG, not PNG: several times faster to encode on phones (iPhones especially) and ~4× smaller to send;
      // WhatsApp re-encodes images as JPEG anyway. Quality 0.92 keeps the text crisp.
      const r = await renderBoardPages({
        ...spec.board, perPage: want, thumbWidth: THUMB_W, type: 'image/jpeg', quality: 0.92, isCancelled: cancelledFor(my),
        onPage: (done, total) => { if (my === gen && total > 1) status.textContent = `جارٍ تجهيز الصور… ${toArabicDigits(done)} من ${toArabicDigits(total)}`; },
      });
      if (my !== gen || closed) return;
      const n = r.blobs.length;
      const jpgName = spec.filename.replace(/\.png$/i, '') + '.jpg';
      const files = r.blobs.map((b, i) => new File([b], pageFileName(jpgName, i, n), { type: 'image/jpeg' }));
      pages = { perPage: want, files, batches: shareBatches(files.map((f) => f.size)) };
      dropThumbs();
      urls = r.thumbs.map((b) => URL.createObjectURL(b));
      thumbs.replaceChildren(...urls.map((u, i) => h('li', null,
        h('img', { src: u, alt: `الصورة ${toArabicDigits(i + 1)} من ${toArabicDigits(n)}`, width: '108', decoding: 'async' }),
        n > 1 ? h('span', { class: 'share-pages-num num', 'aria-hidden': 'true' }, toArabicDigits(i + 1)) : null)));
      thumbs.dataset.pages = String(n);
      status.textContent = `${countLabel(count, STUDENTS)} في ${countLabel(n, IMAGES)}`;
      paintLabels();
      setReady(true);
      if (first) { // the button the dialog was opened from gets the focus once the images are ready
        first = false;
        const target = spec.initial === 'wa' ? waBtn : spec.initial === 'images' ? imgBtn : null;
        if (target && body.isConnected && !body.contains(document.activeElement)) target.focus();
      }
    } catch (err) {
      if (err instanceof RenderCancelled || my !== gen || closed) return;
      console.error(err);
      status.textContent = 'تعذّر إنشاء الصور';
      toast('تعذّر إنشاء الصورة', 'error');
    }
  }

  async function buildPdfFile() {
    const my = ++gen; // the PDF render owns the generation: no PNG render runs alongside it
    const want = perPage;
    const r = await renderBoardPages({ ...spec.board, perPage: want, scale: PDF_SCALE, type: 'image/jpeg', quality: 0.88, isCancelled: cancelledFor(my) });
    const blob = await buildPdf(r.blobs, { title: spec.title });
    if (my !== gen || closed) throw new RenderCancelled();
    const name = spec.filename.replace(/\.png$/i, '') + '.pdf';
    return { perPage: want, file: new File([blob], name, { type: 'application/pdf' }) };
  }

  async function act(btn, fn, close) {
    if (busy || !pages) return;
    busy = true;
    btn.setAttribute('aria-busy', 'true');
    try {
      const res = await fn();
      if (res === 'shared' || res === 'downloaded' || res === 'opened') close();
    } catch (err) {
      if (!(err instanceof RenderCancelled)) {
        console.error(err);
        toast('تعذّرت المشاركة', 'error');
      }
      if (btn === pdfBtn) pdfLabel.textContent = 'إرسال كملف PDF';
    } finally {
      busy = false;
      btn.removeAttribute('aria-busy');
    }
  }

  /** Send the next batch of `key`; the dialog closes after the last one. */
  async function sendBatch(key, send) {
    const batches = batchesOf();
    const k = Math.min(sent[key], batches.length - 1);
    const files = batches[k].map((i) => pages.files[i]);
    const res = await send(files, k === 0);
    if (res !== 'shared' && res !== 'downloaded' && res !== 'opened') return res; // cancelled: same batch again
    sent[key] = k + 1;
    if (sent[key] < batches.length) { paintLabels(); return 'more'; }
    return res;
  }

  const body = h('div', { class: 'share-pages', 'data-share-pages': '' },
    control.el, hint, status, thumbs, batchNote,
    h('div', { class: 'share-pages-actions' }, waBtn, imgBtn, pdfBtn));

  return modal({
    title: spec.heading || 'مشاركة',
    body,
    actions: [{ label: 'إغلاق', value: 'close', kind: 'ghost' }],
    onOpen(dialog, close) {
      dialog.classList.add('modal-share');
      waBtn.addEventListener('click', () => act(waBtn, () => sendBatch('wa', (files, withText) => shareToWhatsApp({
        files, text: withText ? spec.waText || '' : '', title: spec.title, zipName,
      })), close));
      imgBtn.addEventListener('click', () => act(imgBtn, () => sendBatch('images', (files) => shareFiles(files, { title: spec.title, zipName })), close));
      pdfBtn.addEventListener('click', () => act(pdfBtn, async () => {
        if (!pdf || pdf.perPage !== perPage) {
          pdfLabel.textContent = 'جارٍ تجهيز ملف PDF…';
          pdf = await buildPdfFile();
          // The tap's activation may have expired while building (or the browser cannot tell): ask for a fresh tap.
          if (!navigator.userActivation || !navigator.userActivation.isActive) {
            pdfLabel.textContent = 'ملف PDF جاهز — اضغط للإرسال';
            pdfBtn.focus();
            return false;
          }
        }
        pdfLabel.textContent = 'إرسال كملف PDF';
        return shareOrDownload(pdf.file, pdf.file.name, spec.title);
      }, close));
      render();
    },
  }).then(() => {
    closed = true;
    gen++;
    clearTimeout(renderTimer);
    // a pending save still runs (the user's choice is kept)
    dropThumbs();
    pages = null; pdf = null;
  });
}
