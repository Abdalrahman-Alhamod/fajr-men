import { test, assert, assertEqual } from './harness.js';
import { h, confirmDialog, modal, icon, toast, emptyState } from '../../js/ui/dom.js';
import { avatar } from '../../js/ui/avatar.js';

const tick = () => new Promise((r) => setTimeout(r, 0));

test('h builds element with class, text and click handler', () => {
  let calls = 0;
  const b = h('button', { class: 'x', onClick: () => calls++ }, 'نص');
  assertEqual(b.tagName, 'BUTTON');
  assert(b.classList.contains('x'), 'class missing');
  assertEqual(b.textContent, 'نص');
  b.click();
  assertEqual(calls, 1);
});

test('h handles attributes, style object, nested arrays and skips null children', () => {
  const el = h('div', { id: 'a', 'aria-label': 'ل', style: { color: 'red' }, hidden: false },
    [h('span', null, 'a'), null, false, ['b', 1]]);
  assertEqual(el.id, 'a');
  assertEqual(el.getAttribute('aria-label'), 'ل');
  assertEqual(el.style.color, 'red');
  assert(!el.hasAttribute('hidden'), 'false attribute should be omitted');
  assertEqual(el.textContent, 'ab1');
});

test('icon returns an svg for each known name', () => {
  for (const n of ['scan', 'users', 'calendar', 'trophy', 'report', 'settings', 'camera', 'flash', 'share',
    'download', 'plus', 'search', 'trash', 'edit', 'back', 'check', 'x', 'print']) {
    const s = icon(n);
    assertEqual(s.tagName.toLowerCase(), 'svg', n);
    assert(s.childNodes.length > 0, 'empty icon ' + n);
  }
});

test('confirmDialog with requireText resolves false on cancel; confirm disabled until typed', async () => {
  const p = confirmDialog({ title: 'تصفير', message: 'اكتب الكلمة', confirmLabel: 'تصفير', danger: true, requireText: 'تصفير' });
  await tick();
  const dlg = document.querySelector('.modal');
  assert(dlg, 'modal not rendered');
  const confirmBtn = dlg.querySelector('[data-action="confirm"]');
  assert(confirmBtn.disabled, 'confirm should start disabled');
  const input = dlg.querySelector('input');
  input.value = 'تصفير';
  input.dispatchEvent(new Event('input'));
  assert(!confirmBtn.disabled, 'confirm should enable after typing');
  dlg.querySelector('[data-action="cancel"]').click();
  assertEqual(await p, false);
  await new Promise((r) => setTimeout(r, 400));
  assert(!document.querySelector('.modal'), 'modal should be removed');
});

test('confirmDialog resolves true on confirm', async () => {
  const p = confirmDialog({ title: 'حذف', message: 'متأكد؟', confirmLabel: 'حذف' });
  await tick();
  document.querySelector('.modal [data-action="confirm"]').click();
  assertEqual(await p, true);
});

test('modal resolves with action value, null on Escape', async () => {
  const p = modal({ title: 'ع', body: 'نص', actions: [{ label: 'أ', value: 'a' }] });
  await tick();
  document.querySelector('.modal [data-action="a"]').click();
  assertEqual(await p, 'a');
  const p2 = modal({ title: 'ع', body: 'نص', actions: [] });
  await tick();
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  assertEqual(await p2, null);
});

test('toast shows message', () => {
  toast('تم الحفظ', 'success');
  const t = [...document.querySelectorAll('.toast')].pop();
  assert(t && t.textContent.includes('تم الحفظ'), 'toast missing');
  assert(t.classList.contains('toast-success'), 'kind class missing');
});

test('avatar renders initials circle with hue, or photo img', () => {
  const a = avatar({ id: 'abc', name: 'محمد' }, 40);
  assertEqual(a.textContent, 'م');
  assertEqual(a.style.width, '40px');
  assert(a.style.background.includes('hsl') || a.style.background.includes('rgb'), 'no bg');
  const b = avatar({ id: 'x', name: 'علي', photo: new Blob([1], { type: 'image/jpeg' }) });
  assert(b.querySelector('img'), 'photo img missing');
  assert(b.querySelector('img').src.startsWith('blob:'), 'expected blob url');
});

// Integration: boot the real app in an iframe and drive the router.
function loadFrame(src) {
  return new Promise((resolve) => {
    const f = document.createElement('iframe');
    f.style.cssText = 'width:390px;height:844px;border:0;position:absolute;left:-9999px';
    f.onload = () => resolve(f);
    f.src = src;
    document.body.append(f);
  });
}
async function until(fn, ms = 4000) {
  const t0 = performance.now();
  while (performance.now() - t0 < ms) {
    const v = fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error('timed out waiting');
}

test('app shell boots, routes, highlights nav and redirects unknown hashes', async () => {
  const f = await loadFrame('/index.html#/students');
  try {
    const w = f.contentWindow, d = f.contentDocument;
    assertEqual(d.documentElement.getAttribute('dir'), 'rtl');
    await until(() => d.querySelector('#view .empty-state'));
    assertEqual(d.getElementById('page-title').textContent, 'الطلاب');
    assertEqual(d.querySelectorAll('.nav-item:not(.nav-extra)').length, 5);
    assertEqual(d.querySelector('.nav-item.is-active').dataset.nav, 'students');
    assert(['light', 'dark'].includes(d.documentElement.dataset.theme), 'theme applied');

    w.location.hash = '#/student/AB12/edit';
    await until(() => d.getElementById('page-title').textContent === 'تعديل الطالب');
    assertEqual(d.querySelector('.nav-item.is-active').dataset.nav, 'students');
    assertEqual(d.querySelector('#topbar-start a').getAttribute('href'), '#/student/AB12');

    w.location.hash = '#/honor';
    await until(() => d.getElementById('page-title').textContent === 'لوحة الشرف');
    assertEqual(d.querySelector('.nav-item.is-active').dataset.nav, 'honor');

    w.location.hash = '#/does-not-exist';
    await until(() => w.location.hash === '#/scan' && d.getElementById('page-title').textContent === 'المسح');
    assertEqual(d.querySelector('.nav-item.is-active').dataset.nav, 'scan');

    const app = await w.eval("import('/js/app.js')");
    app.navigate('#/cards?id=X');
    await until(() => d.getElementById('page-title').textContent === 'بطاقات QR');
    assertEqual(app.appState.settings.theme, 'auto');
  } finally {
    f.remove();
  }
});

test('h ignores non-function on* props and blocks javascript: URLs', () => {
  const a = h('a', { href: ' javascript:alert(1)', onclick: 'alert(1)', title: 't' }, 'x');
  assert(!a.hasAttribute('href'), 'javascript: href must be dropped');
  assert(!a.hasAttribute('onclick'), 'string handler must be ignored');
  assertEqual(a.getAttribute('title'), 't');
  assertEqual(h('img', { src: 'JaVaScRiPt:x' }).hasAttribute('src'), false);
  assertEqual(h('a', { href: '#/students' }).getAttribute('href'), '#/students');
});

test('modal: background inert + scroll locked while open, Tab stays inside, restored after', async () => {
  const bg = document.createElement('div');
  bg.id = 'fake-shell';
  bg.append(document.createElement('button'));
  document.body.append(bg);
  const p = modal({ title: 'ع', body: 'نص', actions: [{ label: 'أ', value: 'a' }, { label: 'ب', value: 'b', kind: 'primary' }] });
  await new Promise((r) => setTimeout(r, 50));
  assert(bg.inert, 'background should be inert');
  assertEqual(document.body.style.overflow, 'hidden');
  const btns = [...document.querySelectorAll('.modal-actions button')];
  btns[1].focus();
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
  assertEqual(document.activeElement, btns[0], 'Tab from last wraps to first');
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }));
  assertEqual(document.activeElement, btns[1], 'Shift+Tab from first wraps to last');
  btns[0].click();
  assertEqual(await p, 'a');
  assert(!bg.inert, 'inert restored');
  assertEqual(document.body.style.overflow, '');
  bg.remove();
});

test('modal: only the topmost handles Escape; backdrop needs press+release on overlay', async () => {
  const p1 = modal({ title: '1', body: 'x', actions: [] });
  const p2 = modal({ title: '2', body: 'y', actions: [] });
  await tick();
  let settled1 = false; p1.then(() => { settled1 = true; });
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  assertEqual(await p2, null);
  await tick();
  assert(!settled1, 'lower modal must stay open');
  const overlay = [...document.querySelectorAll('.modal-overlay')].find((o) => !o.classList.contains('is-leaving'));
  // drag that starts inside the dialog and ends on the overlay: not a dismiss
  overlay.querySelector('.modal').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
  overlay.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  await tick();
  assert(!settled1, 'drag-out must not dismiss');
  overlay.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
  overlay.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  assertEqual(await p1, null);
});

test('modal closes with null on hashchange', async () => {
  const p = confirmDialog({ title: 'ت', message: 'م' });
  await tick();
  window.dispatchEvent(new HashChangeEvent('hashchange'));
  assertEqual(await p, false);
  const p2 = modal({ title: 'ع', body: 'نص', actions: [{ label: 'أ', value: 'a' }] });
  await tick();
  window.dispatchEvent(new HashChangeEvent('hashchange'));
  assertEqual(await p2, null);
});

test('avatar object URL is revoked once the photo has loaded', async () => {
  const c = document.createElement('canvas');
  c.width = c.height = 4;
  const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
  const el = avatar({ id: 'p', name: 'سالم', photo: blob }, 40); // never inserted into the document
  const img = el.querySelector('img');
  const url = img.src;
  if (!img.complete) await new Promise((r) => img.addEventListener('load', r, { once: true }));
  await tick();
  let fetched = true;
  try { await fetch(url); } catch { fetched = false; }
  assert(!fetched, 'object URL should be revoked after load');
  assert(img.naturalWidth === 4, 'image still decoded');
});

test('toasts never cover an open bottom-sheet dialog on a phone', async () => {
  const f = await loadFrame('/index.html#/settings');
  try {
    const w = f.contentWindow, d = f.contentDocument;
    await until(() => d.querySelector('#view .card'));
    const dom = await w.eval("import('/js/ui/dom.js')");
    const p = dom.modal({ title: 'استعادة', body: 'نص', actions: [{ label: 'دمج', value: 'a', kind: 'primary' }, { label: 'إلغاء', value: 'b' }] });
    dom.toast('تم الدمج: أضيف ١٧ سجل حضور', 'success');
    dom.toast('تم تصفير الحضور', 'success');
    await new Promise((r) => setTimeout(r, 450)); // entry animations
    const modalRect = d.querySelector('.modal').getBoundingClientRect();
    for (const t of d.querySelectorAll('.toast')) {
      const r = t.getBoundingClientRect();
      const overlap = r.bottom > modalRect.top && r.top < modalRect.bottom && r.right > modalRect.left && r.left < modalRect.right;
      assert(!overlap, `toast overlaps the dialog (toast ${Math.round(r.top)}–${Math.round(r.bottom)}, dialog ${Math.round(modalRect.top)}–${Math.round(modalRect.bottom)})`);
    }
    d.querySelector('.modal [data-action="b"]').click();
    assertEqual(await p, 'b');
  } finally {
    f.remove();
  }
});

test('toast live regions: polite and assertive regions are separate (no role=alert inside role=status)', async () => {
  toast('تم الحفظ', 'success');
  toast('تعذّر الحفظ', 'error');
  const host = document.getElementById('toasts');
  assert(!host.hasAttribute('role') && !host.hasAttribute('aria-live'), 'visual host is not a live region');
  assert(!document.querySelector('[role="status"] [role="alert"], [aria-live] [role="alert"]'), 'alert nested in a live region');
  assert(!document.querySelector('[role="alert"] [role="status"]'), 'status nested in alert');
  await new Promise((r) => setTimeout(r, 80));
  assertEqual(document.getElementById('toast-live').textContent, 'تم الحفظ');
  assertEqual(document.getElementById('toast-alert').textContent, 'تعذّر الحفظ');
});

test('emptyState: every dawn illustration has its own SVG ids', () => {
  const a = emptyState({ title: 'أ' });
  const b = emptyState({ title: 'ب' });
  document.body.append(a, b);
  try {
    const ids = [...document.querySelectorAll('.empty-state svg [id]')].map((n) => n.id);
    assertEqual(new Set(ids).size, ids.length, 'duplicate ids: ' + ids.join(','));
    const ref = b.querySelector('g[clip-path]').getAttribute('clip-path');
    assert(b.querySelector(`[id="${ref.slice(5, -1)}"]`), 'clip-path points at its own clipPath');
  } finally { a.remove(); b.remove(); }
});
