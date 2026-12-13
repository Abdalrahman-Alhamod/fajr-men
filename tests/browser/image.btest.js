import { test, assert, assertEqual } from './harness.js';
import { resizePhoto } from '../../js/ui/image.js';
import { periodPicker, halaqaFilter, currentPeriod, storedStart, startChanged } from '../../js/ui/period-picker.js';
import { hijriOf, HIJRI_MONTHS } from '../../js/core/dates.js';
import { toArabicDigits } from '../../js/core/format.js';

function canvasBlob(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#c33'; ctx.fillRect(0, 0, w / 2, h);
  ctx.fillStyle = '#33c'; ctx.fillRect(w / 2, 0, w / 2, h);
  return new Promise((r) => c.toBlob(r, 'image/png'));
}

test('resizePhoto center-crops an 800x400 image to a 256x256 JPEG', async () => {
  const src = await canvasBlob(800, 400);
  const out = await resizePhoto(src);
  assert(out instanceof Blob, 'not a blob');
  assertEqual(out.type, 'image/jpeg');
  const bmp = await createImageBitmap(out);
  assertEqual([bmp.width, bmp.height], [256, 256]);
});

test('resizePhoto honours a custom size', async () => {
  const out = await resizePhoto(await canvasBlob(300, 900), 64);
  const bmp = await createImageBitmap(out);
  assertEqual([bmp.width, bmp.height], [64, 64]);
});

test('resizePhoto rejects a non-image blob', async () => {
  let threw = false;
  try { await resizePhoto(new Blob(['nope'], { type: 'text/plain' })); } catch { threw = true; }
  assert(threw, 'expected rejection');
});

test('halaqaFilter lists الكل, each halaqa and بدون حلقة and reports changes', () => {
  const seen = [];
  const el = halaqaFilter([{ halaqa: 'ب' }, { halaqa: 'أ' }, { halaqa: '' }, { halaqa: 'ب' }], null, (v) => seen.push(v));
  const sel = el.tagName === 'SELECT' ? el : el.querySelector('select');
  const labels = [...sel.options].map((o) => o.textContent);
  assertEqual(labels, ['الكل', 'أ', 'ب', 'بدون حلقة']);
  sel.value = sel.options[3].value; sel.dispatchEvent(new Event('change'));
  sel.value = sel.options[1].value; sel.dispatchEvent(new Event('change'));
  sel.value = sel.options[0].value; sel.dispatchEvent(new Event('change'));
  assertEqual(seen, ['', 'أ', null]);
});

test('periodPicker steps months and toggles to week', () => {
  const seen = [];
  const el = periodPicker({ kind: 'month', value: { cal: 'greg', y: 2026, m: 1 }, cal: 'greg', offset: 0, today: '2026-12-02', onChange: (p) => seen.push(p) });
  el.querySelector('[data-step="-1"]').click();
  assertEqual(seen[0].kind, 'month');
  assertEqual(seen[0].value, { cal: 'greg', y: 2025, m: 12 });
  assertEqual(seen[0].range, { start: '2025-12-01', end: '2025-12-31' });
  el.querySelector('[data-kind="week"]').click();
  const last = seen[seen.length - 1];
  assertEqual(last.kind, 'week');
  assertEqual(last.range.end > last.range.start, true);
});

test('periodPicker: the last 40 / 100 days up to today, stepped by their length, never past today', () => {
  const seen = [];
  const el = periodPicker({ kind: 'month', value: { cal: 'greg', y: 2026, m: 12 }, cal: 'greg', offset: 0, today: '2026-12-13', onChange: (p) => seen.push(p) });
  el.querySelector('[data-kind="d40"]').click();
  assertEqual(seen.at(-1).kind, 'd40');
  assertEqual(seen.at(-1).range, { start: '2026-11-04', end: '2026-12-13' });
  assertEqual(el.querySelector('.period-title').textContent, 'آخر ٤٠ يوماً');
  assert(el.querySelector('[data-step="1"]').disabled, 'no future period');
  el.querySelector('[data-step="-1"]').click();
  assertEqual(seen.at(-1).range, { start: '2026-09-25', end: '2026-11-03' });
  assert(el.querySelector('.period-title').textContent.includes('٣ تشرين الثاني'), el.querySelector('.period-title').textContent);
  el.querySelector('[data-step="1"]').click();
  assertEqual(seen.at(-1).range.end, '2026-12-13');
  el.querySelector('[data-kind="d100"]').click();
  assertEqual(seen.at(-1).range, { start: '2026-09-05', end: '2026-12-13' });
  assertEqual(el.querySelector('.period-title').textContent, 'آخر ١٠٠ يوم');
});

test('periodPicker: a past week turned into 40 days ends on that week\'s end; a future end clamps to today', () => {
  const seen = [];
  const el = periodPicker({ kind: 'week', value: '2026-10-07', cal: 'greg', offset: 0, today: '2026-12-13', onChange: (p) => seen.push(p) });
  const weekEnd = seen.length ? seen.at(-1).range.end : null;
  el.querySelector('[data-kind="d40"]').click();
  const r = seen.at(-1).range;
  assert(r.end < '2026-10-15' && r.end >= '2026-10-07', `ends with the week (${r.end}, ${weekEnd})`);
  el.querySelector('[data-kind="month"]').click();
  assertEqual(seen.at(-1).value, { cal: 'greg', y: 2026, m: 10 }, 'back to that month');
  const f = periodPicker({ kind: 'd40', value: { start: '2026-12-01', end: '2027-01-09' }, cal: 'greg', offset: 0, today: '2026-12-13' });
  assertEqual(f.querySelector('.period-title').textContent, 'آخر ٤٠ يوماً');
});

const clearStarts = () => { for (const k of ['d40', 'd100']) localStorage.removeItem(`fajr.periodStart.${k}`); };
const pickStart = (el, v) => {
  const input = el.querySelector('[data-period-start]');
  input.value = v;
  input.dispatchEvent(new Event('change'));
};

test('periodPicker: «من تاريخ» only for the 40 / 100 days; a picked start gives the N days from it, remembered per kind', () => {
  clearStarts();
  try {
    const seen = [];
    const el = periodPicker({ kind: 'month', value: { cal: 'greg', y: 2026, m: 12 }, cal: 'greg', offset: 0, today: '2026-12-13', onChange: (p) => seen.push(p) });
    const field = el.querySelector('.period-start');
    const input = el.querySelector('[data-period-start]');
    assert(field.hidden, 'no start field for a month');
    el.querySelector('[data-kind="week"]').click();
    assert(field.hidden, 'no start field for a week');
    el.querySelector('[data-kind="d40"]').click();
    assert(!field.hidden, 'start field for 40 days');
    assertEqual(input.type, 'date');
    assertEqual(input.max, '2026-12-13');
    assertEqual(input.getAttribute('aria-label'), 'تاريخ بداية الفترة');
    assertEqual(input.value, '', 'default: no picked start');
    assertEqual(field.textContent, 'من تاريخ');

    pickStart(el, '2026-11-01');
    assertEqual(seen.at(-1).range, { start: '2026-11-01', end: '2026-12-10' });
    assertEqual(el.querySelector('.period-title').textContent, '٤٠ يوماً من ١ تشرين الثاني ٢٠٢٦م');
    assert(!el.querySelector('.period-sub').textContent.includes('اليوم'), 'today (13th) is after the window');
    assertEqual(localStorage.getItem('fajr.periodStart.d40'), '2026-11-01');
    assertEqual(localStorage.getItem('fajr.periodStart.d100'), null, 'per kind');
    assertEqual(input.value, '2026-11-01');

    // a window that ends in the future: not clamped; today is its day k
    pickStart(el, '2026-12-01');
    assertEqual(seen.at(-1).range, { start: '2026-12-01', end: '2027-01-09' });
    assert(el.querySelector('.period-sub').textContent.endsWith(' · اليوم ١٣ من ٤٠'), el.querySelector('.period-sub').textContent);
    assert(el.querySelector('[data-step="1"]').disabled, 'the next window would start after today');

    // a start after today is refused
    const n = seen.length;
    pickStart(el, '2026-12-14');
    assertEqual(seen.length, n, 'no change');
    assertEqual(input.value, '2026-12-01', 'previous value kept');
    assertEqual(localStorage.getItem('fajr.periodStart.d40'), '2026-12-01');

    // the arrows keep a picked-start window (start ± 40)
    el.querySelector('[data-step="-1"]').click();
    assertEqual(seen.at(-1).range, { start: '2026-10-22', end: '2026-11-30' });
    assertEqual(el.querySelector('.period-title').textContent, '٤٠ يوماً من ٢٢ تشرين الأول ٢٠٢٦م');
    assert(!el.querySelector('[data-step="1"]').disabled, 'back to the window that holds today');
    el.querySelector('[data-step="1"]').click();
    assertEqual(seen.at(-1).range, { start: '2026-12-01', end: '2027-01-09' });

    // switching kinds: 100 days has no start; back to 40 days opens on the picked one
    el.querySelector('[data-kind="d100"]').click();
    assertEqual(seen.at(-1).range, { start: '2026-09-05', end: '2026-12-13' });
    assertEqual(input.value, '');
    el.querySelector('[data-kind="d40"]').click();
    assertEqual(seen.at(-1).range, { start: '2026-12-01', end: '2027-01-09' });

    // clearing: the last 40 days up to today, and the key is removed
    pickStart(el, '');
    assertEqual(seen.at(-1).range, { start: '2026-11-04', end: '2026-12-13' });
    assertEqual(el.querySelector('.period-title').textContent, 'آخر ٤٠ يوماً');
    assertEqual(localStorage.getItem('fajr.periodStart.d40'), null);
  } finally { clearStarts(); }
});

test('periodPicker: a remembered start opens the 40 / 100 days on it (currentPeriod / startChanged)', () => {
  clearStarts();
  try {
    localStorage.setItem('fajr.periodStart.d100', '2026-12-01');
    assertEqual(storedStart('d100', '2026-12-13'), '2026-12-01');
    assertEqual(storedStart('d100', '2026-11-30'), null, 'a start after today is ignored');
    const cur = currentPeriod('d100', '2026-12-13');
    assertEqual({ start: cur.start, end: cur.end }, { start: '2026-12-01', end: '2027-03-10' });
    assertEqual(currentPeriod('d40', '2026-12-13'), { start: '2026-11-04', end: '2026-12-13' });
    assert(!startChanged('d100', cur, '2026-12-13'), 'same start');
    assert(startChanged('d100', { start: '2026-09-05', end: '2026-12-13' }, '2026-12-13'), 'picked elsewhere');
    assert(!startChanged('month', null, '2026-12-13'));
    const el = periodPicker({ kind: 'd100', value: null, cal: 'hijri', offset: 0, today: '2026-12-13' });
    assert(el.querySelector('.period-title').textContent.startsWith('١٠٠ يوم من '), el.querySelector('.period-title').textContent);
    assert(el.querySelector('.period-sub').textContent.endsWith(' · اليوم ١٣ من ١٠٠'), el.querySelector('.period-sub').textContent);
    assertEqual(el.querySelector('[data-period-start]').value, '2026-12-01');
    localStorage.removeItem('fajr.periodStart.d100');
    assert(startChanged('d100', cur, '2026-12-13'), 'cleared elsewhere');
  } finally { clearStarts(); }
});

test('periodPicker: the exact Hijri title of a picked start, with Hijri offset 0 and 1; the field after the arrows', () => {
  clearStarts();
  try {
    for (const offset of [0, 1]) {
      const { y, m, d } = hijriOf('2026-11-01', offset);
      const el = periodPicker({ kind: 'd40', value: null, cal: 'hijri', offset, today: '2026-12-13' });
      pickStart(el, '2026-11-01');
      assertEqual(el.querySelector('.period-title').textContent,
        `٤٠ يوماً من ${toArabicDigits(d)} ${HIJRI_MONTHS[m - 1]} ${toArabicDigits(y)}هـ`, `offset ${offset}`);
      // the field shows the picked start on its window, and the shown window's start after the arrows
      const input = el.querySelector('[data-period-start]');
      assertEqual(input.value, '2026-11-01');
      el.querySelector('[data-step="-1"]').click();
      assertEqual(input.value, '2026-09-22');
      assertEqual(localStorage.getItem('fajr.periodStart.d40'), '2026-11-01', 'the arrows keep the stored start');
      el.querySelector('[data-step="1"]').click();
      assertEqual(input.value, '2026-11-01');
    }
  } finally { clearStarts(); }
});
