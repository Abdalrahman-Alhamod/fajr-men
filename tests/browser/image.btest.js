import { test, assert, assertEqual } from './harness.js';
import { resizePhoto } from '../../js/ui/image.js';
import { periodPicker, halaqaFilter } from '../../js/ui/period-picker.js';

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
