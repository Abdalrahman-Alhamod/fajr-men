// Quick photo mode (#/students/photos[?halaqa=…]): steps through the students without a photo one at a time —
// the name large, «التقاط صورة» (camera) or «من المعرض», «تخطَّ» and «التالي», progress «٣ من ١٢». A picked photo is
// resized (ui/image.js resizePhoto) and saved at once, so leaving half way loses nothing.

import { h, icon, mount, emptyState, toast } from '../ui/dom.js';
import { avatar } from '../ui/avatar.js';
import { resizePhoto } from '../ui/image.js';
import { announceDataChange } from '../ui/backup-flow.js';
import { listStudents, updateStudent } from '../data/repo.js';
import { filterStudents } from '../core/search.js';
import { toArabicDigits, countLabel } from '../core/format.js';
import { isScanner, scannerOnlyCard } from '../ui/sync-gate.js';
import { cardsLinkFor, tabStore } from '../core/cards-new.js';

const PHOTOS = { one: 'صورة واحدة', two: 'صورتان', few: 'صور', many: 'صورة' };
const STUDENTS = { one: 'طالب واحد', two: 'طالبان', few: 'طلاب', many: 'طالباً' };

export async function render(root, params = {}) {
  if (isScanner()) { // a scanner device changes no photos (app.js redraws this route when the role changes)
    root.append(h('section', { class: 'page quick-photos-page' }, scannerOnlyCard()));
    return;
  }
  const halaqa = Object.prototype.hasOwnProperty.call(params, 'halaqa') ? String(params.halaqa) : null;
  const all = await listStudents();
  const scope = halaqa === null ? filterStudents(all) : filterStudents(all, { halaqa });
  // The queue is fixed when the mode opens: a student who gets a photo stays in it (so «٣ من ١٢» stays true).
  const queue = scope.filter((s) => !(s.photo instanceof Blob));
  const page = h('section', { class: 'page quick-photos-page' });
  root.append(page);

  if (!queue.length) {
    page.append(h('div', { class: 'card card-hero' }, emptyState({
      icon: 'image', title: scope.length ? 'لكل الطلاب صور' : 'لا يوجد طلاب بعد',
      text: scope.length ? 'لا يوجد طالب بدون صورة هنا.' : 'أضف الطلاب أولاً.',
      action: h('a', { href: '#/students', class: 'btn btn-primary' }, 'قائمة الطلاب'),
    })));
    return;
  }

  let i = 0;
  let added = 0, skipped = 0;
  let busy = false;
  const saved = new Set();

  const progressText = h('span', { class: 'qp-progress-text', 'data-progress': '', 'aria-live': 'polite' });
  const bar = h('span', { class: 'meter qp-meter', 'aria-hidden': 'true' }, h('span'));
  const media = h('div', { class: 'qp-media' });
  const name = h('h2', { class: 'qp-name', 'data-qp-name': '' });
  const sub = h('p', { class: 'qp-sub' });
  const status = h('p', { class: 'qp-status', role: 'status' });

  const inputs = [['environment', 'camera'], [null, 'gallery']].map(([capture, kind]) => {
    const input = h('input', { type: 'file', accept: 'image/*', capture, class: 'sr-only', tabindex: '-1', 'aria-hidden': 'true', 'data-qp-input': kind });
    input.addEventListener('change', () => onFile(input));
    return input;
  });
  const takeBtn = h('button', { type: 'button', class: 'btn btn-primary btn-block qp-take', 'data-action': 'qp-take', onClick: () => { if (!busy) inputs[0].click(); } },
    icon('camera'), 'التقاط صورة');
  const galleryBtn = h('button', { type: 'button', class: 'btn', 'data-action': 'qp-gallery', onClick: () => { if (!busy) inputs[1].click(); } },
    icon('image'), 'من المعرض');
  const skipBtn = h('button', { type: 'button', class: 'btn btn-ghost', 'data-action': 'qp-skip', onClick: () => { if (!busy) { skipped++; next(); } } },
    'تخطَّ');
  const nextLabel = h('span', null, 'التالي');
  const nextBtn = h('button', { type: 'button', class: 'btn', 'data-action': 'qp-next', onClick: () => { if (!busy) next(); } },
    nextLabel, icon('forward', 18));
  const stage = h('div', { class: 'card card-hero qp-card' },
    h('div', { class: 'qp-progress' }, progressText, bar),
    media, name, sub,
    takeBtn,
    h('div', { class: 'qp-actions' }, galleryBtn, skipBtn, nextBtn),
    status, inputs);
  page.append(stage);

  function paint() {
    const s = queue[i];
    progressText.textContent = `${toArabicDigits(i + 1)} من ${toArabicDigits(queue.length)}`;
    bar.firstChild.style.inlineSize = `${Math.round((100 * (i + 1)) / queue.length)}%`;
    mount(media, avatar(s, 160)); // always shown here: this screen is about the photo
    name.textContent = s.name;
    sub.textContent = [s.halaqa, s.id].filter(Boolean).join(' · ');
    const has = saved.has(s.id);
    status.textContent = has ? 'تم حفظ الصورة ✓' : '';
    takeBtn.lastChild.textContent = has ? 'إعادة التقاط' : 'التقاط صورة';
    skipBtn.hidden = has;
    nextBtn.classList.toggle('btn-primary', has);
    nextLabel.textContent = i + 1 < queue.length ? 'التالي' : 'إنهاء';
  }

  function next() {
    if (i + 1 < queue.length) { i++; paint(); return; }
    finish();
  }

  function finish() {
    const left = queue.length - saved.size;
    mount(page, h('div', { class: 'card card-hero qp-done' }, emptyState({
      icon: 'check', title: added ? `أُضيفت ${countLabel(added, PHOTOS)}` : 'لم تُضف صور',
      text: left ? `بقي بدون صورة: ${countLabel(left, STUDENTS)}${skipped ? ' (يمكنك العودة إليهم لاحقاً)' : ''}.` : 'أصبح لكل الطلاب هنا صور.',
      action: h('div', { class: 'toolbar toolbar-center' },
        h('a', { href: '#/students', class: 'btn btn-primary' }, 'قائمة الطلاب'),
        left ? h('button', { type: 'button', class: 'btn', onClick: () => { page.remove(); render(root, params); } }, icon('camera', 18), 'متابعة الإضافة') : null,
        // the cards of the students photographed in this session (none: all the cards)
        h('a', { href: cardsLinkFor([...saved], tabStore()), class: 'btn' }, icon('qr', 18), 'طباعة البطاقات')),
    })));
  }

  async function onFile(input) {
    const file = input.files && input.files[0];
    input.value = '';
    if (!file || busy) return;
    const s = queue[i];
    busy = true;
    stage.setAttribute('aria-busy', 'true');
    status.textContent = 'جارٍ الحفظ…';
    try {
      const photo = await resizePhoto(file);
      const updated = await updateStudent(s.id, { photo });
      queue[i] = updated || { ...s, photo };
      if (!saved.has(s.id)) added++;
      saved.add(s.id);
      announceDataChange();
      paint();
    } catch (err) {
      console.error(err);
      status.textContent = '';
      toast('تعذّر قراءة الصورة. جرّب صورة أخرى.', 'error');
    } finally {
      busy = false;
      stage.removeAttribute('aria-busy');
    }
  }

  paint();
}
