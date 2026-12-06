// «مشاركة» dialog of the honor boards and the daily report: the board is rendered as pages of at most N students
// (Settings → «عدد الطلاب في كل صورة», adjustable here too and remembered), previewed as thumbnails, then sent
// all at once: «إرسال عبر واتساب» (the images + the text summary as caption), «مشاركة الصور» (share sheet; a
// WhatsApp album) or «إرسال كملف PDF» (one A4 page per image; WhatsApp sends documents uncompressed).
// The images are rendered before the buttons are enabled, so a tap opens the share sheet while it still counts as a
// user gesture. The PDF is built on its first tap; if that took long enough for the gesture to expire, the button
// asks for a second tap.

import { h, icon, modal, toast } from './dom.js';
import { renderBoardPages } from './board-pages.js';
import { shareFiles, shareOrDownload } from './share.js';
import { shareToWhatsApp } from './whatsapp-share.js';
import { announceSettings } from './backup-flow.js';
import { saveSettings } from '../data/repo.js';
import { buildPdf } from '../core/pdf.js';
import { PER_IMAGE, cleanPerImage, pageFileName } from '../core/pages.js';
import { toArabicDigits, countLabel } from '../core/format.js';

const IMAGES = { one: 'صورة واحدة', two: 'صورتين', few: 'صور', many: 'صورة' }; // after «في»
const STUDENTS = { one: 'طالب واحد', two: 'طالبان', few: 'طلاب', many: 'طالباً' };
const PDF_SCALE = 2; // 2160 px wide pages: ≥ 280 dpi across the A4 width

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
  let gen = 0;
  let pages = null; // {perPage, files: File[]}
  let pdf = null; // {perPage, file: File}
  let urls = [];
  let saveTimer = 0;
  let busy = false;
  let first = true;
  const count = Array.isArray(spec.board?.entries) ? spec.board.entries.length : 0;

  const status = h('p', { class: 'share-pages-status', 'aria-live': 'polite', 'data-share-status': '' });
  const thumbs = h('ol', { class: 'share-pages-thumbs', 'aria-label': 'معاينة الصور' });
  const waBtn = h('button', { type: 'button', class: 'btn btn-wa', 'data-action': 'send-wa' }, icon('whatsapp'), h('span', null, 'إرسال عبر واتساب'));
  const imgBtn = h('button', { type: 'button', class: 'btn btn-primary', 'data-action': 'send-images' }, icon('share'), h('span', null, 'مشاركة الصور'));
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

  function persist(n) {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => {
      try {
        const next = await saveSettings({ studentsPerImage: n });
        announceSettings(next);
        spec.onPerPage?.(next.studentsPerImage);
      } catch (err) { console.error(err); }
    }, 400);
  }

  let renderTimer = 0;
  function schedule() {
    clearTimeout(renderTimer);
    setReady(false);
    renderTimer = setTimeout(render, 250);
  }

  async function render() {
    const my = ++gen;
    const want = perPage;
    pages = null; pdf = null;
    pdfLabel.textContent = 'إرسال كملف PDF';
    setReady(false);
    status.textContent = 'جارٍ تجهيز الصور…';
    try {
      const r = await renderBoardPages({
        ...spec.board, perPage: want,
        onPage: (done, total) => { if (my === gen && total > 1) status.textContent = `جارٍ تجهيز الصور… ${toArabicDigits(done)} من ${toArabicDigits(total)}`; },
      });
      if (my !== gen) return;
      const n = r.blobs.length;
      const files = r.blobs.map((b, i) => new File([b], pageFileName(spec.filename, i, n), { type: 'image/png' }));
      pages = { perPage: want, files };
      for (const u of urls) URL.revokeObjectURL(u);
      urls = r.blobs.map((b) => URL.createObjectURL(b));
      thumbs.replaceChildren(...urls.map((u, i) => h('li', null,
        h('img', { src: u, alt: `الصورة ${toArabicDigits(i + 1)} من ${toArabicDigits(n)}`, width: '108', loading: 'lazy' }),
        n > 1 ? h('span', { class: 'share-pages-num num', 'aria-hidden': 'true' }, toArabicDigits(i + 1)) : null)));
      thumbs.dataset.pages = String(n);
      status.textContent = `${countLabel(count, STUDENTS)} في ${countLabel(n, IMAGES)}`;
      setReady(true);
      if (first) { // the button the dialog was opened from gets the focus once the images are ready
        first = false;
        const target = spec.initial === 'wa' ? waBtn : spec.initial === 'images' ? imgBtn : null;
        if (target && body.isConnected && !body.contains(document.activeElement)) target.focus();
      }
    } catch (err) {
      if (my !== gen) return;
      console.error(err);
      status.textContent = 'تعذّر إنشاء الصور';
      toast('تعذّر إنشاء الصورة', 'error');
    }
  }

  async function buildPdfFile() {
    const want = perPage;
    const r = await renderBoardPages({ ...spec.board, perPage: want, scale: PDF_SCALE, type: 'image/jpeg', quality: 0.88 });
    const jpegs = await Promise.all(r.blobs.map(async (b) => new Uint8Array(await b.arrayBuffer())));
    const bytes = buildPdf(jpegs, { title: spec.title });
    const name = spec.filename.replace(/\.png$/i, '') + '.pdf';
    return { perPage: want, file: new File([bytes], name, { type: 'application/pdf' }) };
  }

  async function act(btn, fn, close) {
    if (busy || !pages) return;
    busy = true;
    btn.setAttribute('aria-busy', 'true');
    try {
      const res = await fn();
      if (res === 'shared' || res === 'downloaded' || res === 'opened') close();
    } catch (err) {
      console.error(err);
      toast('تعذّرت المشاركة', 'error');
    } finally {
      busy = false;
      btn.removeAttribute('aria-busy');
    }
  }

  const body = h('div', { class: 'share-pages', 'data-share-pages': '' },
    control.el, hint, status, thumbs,
    h('div', { class: 'share-pages-actions' }, waBtn, imgBtn, pdfBtn));

  return modal({
    title: spec.heading || 'مشاركة',
    body,
    actions: [{ label: 'إغلاق', value: 'close', kind: 'ghost' }],
    onOpen(dialog, close) {
      dialog.classList.add('modal-share');
      waBtn.addEventListener('click', () => act(waBtn, () => shareToWhatsApp({
        files: pages.files, text: spec.waText || '', title: spec.title, zipName: spec.filename.replace(/\.png$/i, '') + '.zip',
      }), close));
      imgBtn.addEventListener('click', () => act(imgBtn, () => shareFiles(pages.files, {
        title: spec.title, zipName: spec.filename.replace(/\.png$/i, '') + '.zip',
      }), close));
      pdfBtn.addEventListener('click', () => act(pdfBtn, async () => {
        if (!pdf || pdf.perPage !== perPage) {
          const my = gen;
          pdfLabel.textContent = 'جارٍ تجهيز ملف PDF…';
          const built = await buildPdfFile();
          if (my !== gen) return false;
          pdf = built;
          // The tap's user activation may have expired while building: then the share sheet would be refused.
          if (navigator.userActivation && !navigator.userActivation.isActive) {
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
    gen++;
    clearTimeout(renderTimer);
    // a pending save still runs (the user's choice is kept)
    for (const u of urls) URL.revokeObjectURL(u);
    urls = [];
  });
}
