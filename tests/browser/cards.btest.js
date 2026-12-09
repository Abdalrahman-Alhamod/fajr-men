// QR card export: layouts at real size, hand-picked selection, cut marks, ZIP of high-res PNGs.
import { test, assert, assertEqual } from './harness.js';
import * as repo from '../../js/data/repo.js';
import { render as renderCards, fitNameSize } from '../../js/views/cards.js';
import { buildCardsZip, buildCardsZipPart, cardPngName, cardsZipName, renderStudentCard } from '../../js/ui/card-export.js';
import { renderCardPng } from '../../js/ui/board-canvas.js';
import { qrMatrix } from '../../js/ui/qr.js';
import { encodeStudentQr } from '../../js/core/qr-payload.js';
import { layoutOf, cardSlots } from '../../js/core/card-layouts.js';
import { takeCleanups } from '../../js/ui/shell.js';
import { closeAllModals } from '../../js/ui/dom.js';

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

async function withDb(fn) {
  const name = 'cards21-test-' + crypto.randomUUID();
  await repo.initRepo(name);
  const root = document.createElement('div');
  document.body.append(root);
  try { await fn(root); } finally {
    closeAllModals();
    for (const f of takeCleanups().reverse()) await f();
    root.remove();
    repo.closeRepo();
    await new Promise((res) => { const q = indexedDB.deleteDatabase(name); q.onsuccess = q.onerror = q.onblocked = () => res(); });
  }
}

async function seed(n, halaqa = (i) => (i % 2 ? 'حلقة ١' : '')) {
  const out = [];
  for (let i = 0; i < n; i++) out.push(await repo.createStudent({ name: `طالب رقم ${i + 1}`, halaqa: halaqa(i) }));
  return out;
}

async function view(root, params = {}) {
  for (const f of takeCleanups().reverse()) await f();
  root.replaceChildren();
  await renderCards(root, params);
  return root;
}

function decodePngBlob(blob, scale = 1) {
  return createImageBitmap(blob).then((bmp) => {
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
    const x = c.getContext('2d');
    x.imageSmoothingEnabled = true;
    x.drawImage(bmp, 0, 0, c.width, c.height);
    bmp.close();
    return { w: c.width, data: jsQR(x.getImageData(0, 0, c.width, c.height).data, c.width, c.height)?.data ?? null };
  });
}

test('cards: each layout puts perPage cards on a real-size A4 sheet at mm slots', async () => {
  await withDb(async (root) => {
    await seed(25);
    for (const [layout, per, w] of [['8', 8, '95mm'], ['cr80', 10, '85.6mm'], ['stickers', 20, '48mm']]) {
      await repo.saveSettings({ cardLayout: layout });
      await view(root);
      const sheets = [...root.querySelectorAll('.card-sheet')];
      assertEqual(sheets.length, Math.ceil(25 / per), `${layout} sheets`);
      assertEqual(sheets.map((s) => s.querySelectorAll('.qr-card').length).reduce((a, b) => a + b), 25);
      assert(sheets.every((s) => s.classList.contains(`layout-${layoutOf(layout).key}`)), 'layout class (the value a legacy key stands for)');
      const card = root.querySelector('.qr-card');
      assertEqual(card.style.width, w, `${layout} card width`);
      assert(root.querySelector('.card-sheet svg.crop-marks path')?.getAttribute('d').startsWith('M'), 'crop marks');
      assertEqual(root.querySelector('.cards-page').dataset.layout, layoutOf(layout).key, 'the page shows the layout value');
      assert(root.querySelector(`[data-size="${layoutOf(layout).preset}"]`).getAttribute('aria-pressed') === 'true', 'the picker shows the size');
      if (layout === 'stickers') {
        assert(card.classList.contains('qr-sticker') && !card.querySelector('.badge-panel'), 'sticker = QR + name');
        assert(card.querySelector('.qr-card-name') && card.querySelector('.qr-code'), 'sticker parts');
      } else {
        assert(card.classList.contains('qr-badge') && card.querySelector('.badge-panel') && card.querySelector('.qr-card-id'), 'landscape badge parts');
      }
    }
  });
});

test('cards: the size picker switches in place and is remembered; counts «ن بطاقة — ن صفحات»', async () => {
  await withDb(async (root) => {
    await seed(25);
    await view(root);
    const settle = async () => {
      for (let i = 0; i < 50 && root.querySelector('.card-sheets[aria-busy]'); i++) await tick(10);
      await tick(20);
    };
    assertEqual(root.querySelector('[data-counts]').textContent, '٢٥ بطاقة — ٣ صفحات'); // default: standard badges, 10 per page (packed)
    root.querySelector('[data-sizes-more]').click();
    root.querySelector('[data-size="md"]').click();
    await settle();
    assertEqual(root.querySelector('[data-counts]').textContent, '٢٥ بطاقة — ٤ صفحات');
    root.querySelector('[data-size="wide"]').click();
    root.querySelector('[data-orient="l"]').click();
    await settle();
    assertEqual(root.querySelector('[data-counts]').textContent, '٢٥ بطاقة — ٤ صفحات');
    root.querySelector('[data-size="std"]').click();
    await settle();
    assertEqual(root.querySelectorAll('.card-sheet').length, 3);
    assertEqual(root.querySelector('[data-counts]').textContent, '٢٥ بطاقة — ٣ صفحات');
    assertEqual((await repo.getSettings()).cardLayout, 'std-l', 'saved as the layout value');
    root.querySelector('[data-size="stickers"]').click();
    await settle();
    assertEqual(root.querySelector('[data-counts]').textContent, '٢٥ ملصقاً — صفحتان');
  });
});

test('cards: cut marks toggle hides/shows guides and is saved (device-local, not in backups)', async () => {
  await withDb(async (root) => {
    await seed(2);
    await view(root);
    const sheets = root.querySelector('.card-sheets');
    assert(sheets.classList.contains('has-cuts'), 'on by default');
    const sw = root.querySelector('[data-cuts]');
    sw.checked = false; sw.dispatchEvent(new Event('change'));
    assert(!sheets.classList.contains('has-cuts'), 'off');
    await tick(50);
    assertEqual((await repo.getSettings()).cardCutMarks, false);
    const backup = await repo.exportBackup();
    assert(!('cardCutMarks' in backup.settings) && !('cardLayout' in backup.settings), 'local-only keys');
  });
});

test('cards: hand-picked selection (search + checkboxes) works with the halaqa filter', async () => {
  await withDb(async (root) => {
    const st = await seed(6); // odd indexes in حلقة ١
    await view(root);
    root.querySelector('[data-action="pick"]').click();
    await tick(50);
    const dlg = document.querySelector('.pick-modal');
    assert(dlg, 'selection sheet open');
    assertEqual(dlg.querySelectorAll('.pick-item').length, 6);
    const search = dlg.querySelector('input[type="search"]');
    search.value = 'رقم 2'; search.dispatchEvent(new Event('input'));
    assertEqual([...dlg.querySelectorAll('.pick-item')].filter((x) => !x.closest('li').hidden).length, 1);
    dlg.querySelector('[data-pick-all]').click(); // selects the visible one only
    search.value = ''; search.dispatchEvent(new Event('input'));
    dlg.querySelector(`[data-pick="${st[3].id}"] input`).click();
    dlg.querySelector(`[data-pick="${st[4].id}"] input`).click();
    assert(/٣/.test(dlg.querySelector('.pick-count').textContent), 'count shows 3');
    dlg.querySelector('[data-action="done"]').click();
    await tick(250);
    const ids = () => [...root.querySelectorAll('.qr-card')].map((c) => c.dataset.id).sort();
    assertEqual(ids(), [st[1].id, st[3].id, st[4].id].sort());
    assert(/\(٣\)/.test(root.querySelector('[data-action="pick"]').textContent), 'button shows the count');
    assert(!root.querySelector('[data-action="clear-pick"]').hidden, 'clear chip visible');
    // halaqa filter narrows the picked set (st[1], st[3] are in حلقة ١; st[4] is not)
    const sel = root.querySelector('select.halaqa-filter');
    sel.value = 'حلقة ١'; sel.dispatchEvent(new Event('change'));
    await tick(100);
    assertEqual(ids(), [st[1].id, st[3].id].sort());
    assert(/\(٢ من ٣\)/.test(root.querySelector('[data-action="pick"]').textContent), 'count = picked cards in the filter');
    assert(location.hash.includes('halaqa='), 'filter in the URL');
    root.querySelector('[data-action="clear-pick"]').click();
    await tick(100);
    assertEqual(root.querySelectorAll('.qr-card').length, 3);
    history.replaceState(null, '', location.pathname + location.search);
  });
});

test('cards: empty states (no students, empty filter); single ?id has download + share', async () => {
  await withDb(async (root) => {
    await view(root);
    assert(root.querySelector('.cards-empty .empty-state'), 'no students → empty state');
    assert(root.querySelector('[data-action="print"]').disabled, 'print disabled');
    const [a] = await seed(1, () => 'حلقة ١');
    await view(root, { halaqa: '' });
    assert(root.querySelector('.cards-empty'), 'empty filter');
    await view(root, { id: a.id });
    assertEqual(root.querySelectorAll('.card-sheet .qr-card').length, 1);
    assert(root.querySelector('.card-sheets.is-single'), 'single sheet');
    assert(root.querySelector('[data-action="download-card"]') && root.querySelector('[data-action="share-card"]'), 'single actions');
    assertEqual(root.querySelector('[data-counts]').textContent, 'بطاقة واحدة — صفحة واحدة');
  });
});

test('fitNameSize: short names keep the largest size, long names shrink (never below the minimum)', () => {
  const fit = { w: 38.5, max: 5, min: 3.3 };
  assertEqual(fitNameSize('علي', fit), 5);
  const long = fitNameSize('عبدالرحمن عبدالعزيز بن سالم بن عبدالله القحطاني الدوسري', fit);
  assert(long < 5 && long >= 3.3, `long → ${long}`);
});

test('card PNG: ≥ 1200 px by default (any width on request), decodes at full and 50% size', async () => {
  const s = { id: 'F7K3M9', name: 'عبدالرحمن عبدالعزيز القحطاني', halaqa: 'حلقة عمر' };
  const blob = await renderStudentCard(s, { mosqueName: 'جامع النور' });
  const full = await decodePngBlob(blob);
  assert(full.w >= 1200, `width ${full.w}`);
  assertEqual(full.data, encodeStudentQr(s));
  assertEqual((await decodePngBlob(blob, 0.5)).data, encodeStudentQr(s));
  const wide = await renderCardPng({ student: s, qr: qrMatrix(encodeStudentQr(s)), width: 1600 });
  assertEqual((await createImageBitmap(wide)).width, 1600);
});

test('buildCardsZip: store-only ZIP of named PNGs (progress, unique names), abort stops it', async () => {
  const sts = [{ id: 'AAAA22', name: 'سالم / علي' }, { id: 'BBBB33', name: 'ماجد' }, { id: 'CCCC44', name: 'سالم / علي' }];
  const seen = [];
  const zip = await buildCardsZip(sts, { onProgress: (d, t) => seen.push(`${d}/${t}`) });
  assertEqual(zip.type, 'application/zip');
  assertEqual(seen, ['1/3', '2/3', '3/3']);
  const u = new Uint8Array(await zip.arrayBuffer());
  const dv = new DataView(u.buffer);
  const eocd = u.length - 22;
  assertEqual(dv.getUint32(eocd, true), 0x06054b50);
  assertEqual(dv.getUint16(eocd + 10, true), 3);
  let p = dv.getUint32(eocd + 16, true);
  const names = [];
  for (let i = 0; i < 3; i++) {
    const nlen = dv.getUint16(p + 28, true);
    const size = dv.getUint32(p + 20, true);
    const local = dv.getUint32(p + 42, true);
    names.push(new TextDecoder().decode(u.subarray(p + 46, p + 46 + nlen)));
    const start = local + 30 + dv.getUint16(local + 26, true);
    const png = new Blob([u.slice(start, start + size)], { type: 'image/png' });
    assertEqual((await decodePngBlob(png)).data, encodeStudentQr(sts[i]), `entry ${i}`);
    p += 46 + nlen;
  }
  assertEqual(names, ['سالم-علي-AAAA22.png', 'ماجد-BBBB33.png', 'سالم-علي-CCCC44.png']);
  assertEqual(cardPngName({ id: 'X1', name: 'a:b*c' }), 'abc-X1.png');
  assertEqual(cardsZipName({ mosqueName: '', scope: 'الكل' }), 'بطاقات-رجال-الفجر-الكل.zip');
  assertEqual(cardsZipName({ mosqueName: 'جامع النور', scope: 'حلقة أبي بكر' }), 'بطاقات-جامع-النور-حلقة-أبي-بكر.zip');
  const ctl = new AbortController();
  let err = null;
  try { await buildCardsZip(sts, { signal: ctl.signal, onProgress: () => ctl.abort() }); } catch (e) { err = e; }
  assertEqual(err?.name, 'AbortError');
});

test('buildCardsZipPart: parts capped by card count and by bytes (always ≥ 1 card); part file names', async () => {
  const sts = [{ id: 'AAAA22', name: 'سالم' }, { id: 'BBBB33', name: 'ماجد' }, { id: 'CCCC44', name: 'ناصر' }];
  const count = async (blob) => new DataView(await blob.arrayBuffer()).getUint16(blob.size - 22 + 10, true);
  const a = await buildCardsZipPart(sts, { start: 0, maxCards: 2 });
  assertEqual([a.count, await count(a.blob)], [2, 2]);
  const b = await buildCardsZipPart(sts, { start: 2, maxCards: 2 });
  assertEqual([b.count, await count(b.blob)], [1, 1]);
  const c = await buildCardsZipPart(sts, { start: 0, maxBytes: 1 });
  assertEqual(c.count, 1, 'at least one card per part');
  const one = (await renderStudentCard(sts[0])).size;
  const d = await buildCardsZipPart(sts, { start: 0, maxBytes: Math.round(one * 2.5) });
  assert(d.count === 2 && d.blob.size <= Math.round(one * 2.5), `byte cap: ${d.count} cards, ${d.blob.size} B`);
  assert(one <= 250 * 1024, `card PNG ${one} B ≤ 250 KB`);
  assertEqual(cardsZipName({ scope: 'الكل', part: 2, parts: 5 }), 'بطاقات-رجال-الفجر-الكل-جزء-2-من-5.zip');
});

test('cards: ZIP dialog cancel stops the export (no ready state, no error)', async () => {
  await withDb(async (root) => {
    await seed(12);
    await view(root);
    const before = new Set(document.querySelectorAll('.toast-error'));
    root.querySelector('[data-action="zip"]').click();
    await tick(150);
    const dlg = document.querySelector('.zip-modal');
    assert(dlg, 'dialog open');
    dlg.querySelector('[data-action="cancel"]').click();
    await tick(1500);
    assert(!document.querySelector('.zip-modal.is-ready'), 'never became ready');
    assert(!document.querySelector('.modal-overlay:not(.is-leaving) .zip-modal'), 'dialog closed');
    const errs = [...document.querySelectorAll('.toast-error')].filter((t) => !before.has(t)).map((t) => t.textContent);
    assert(!errs.length, 'no error toast: ' + errs.join(' / '));
  });
});

test('cardPngName / fileSafe drop bidi, zero-width and control characters', () => {
  assertEqual(cardPngName({ id: 'F7K3M9', name: '‮أحمد​ محمد⁦\u0007' }), 'أحمد-محمد-F7K3M9.png');
});

test('cards: turned slots — every card fills its slot footprint, unclipped, and each back sits behind its front', async () => {
  await withDb(async (root) => {
    const css = document.createElement('link'); // the runner page has no styles; positions come from the app's CSS
    css.rel = 'stylesheet'; css.href = '../../css/app.css';
    await new Promise((res) => { css.onload = css.onerror = res; document.head.append(css); });
    try {
    await seed(25);
    await repo.saveSettings({ socialLinks: { telegram: 'fajr_men' }, cardBack: true });
    for (const layout of ['std-p', 'md-p', 'cr80', '8']) {
      await repo.saveSettings({ cardLayout: layout });
      await view(root);
      for (let i = 0; i < 50 && root.querySelector('.card-sheets[aria-busy]'); i++) await tick(10);
      await tick(30);
      const L = layoutOf(layout);
      const slots = cardSlots(layout);
      const sheets = [...root.querySelectorAll('.card-sheet:not(.is-back)')];
      const backs = [...root.querySelectorAll('.card-sheet.is-back')];
      assert(sheets.length && backs.length, `${layout} has fronts and backs`);
      const mmOf = (sheet) => { const r = sheet.getBoundingClientRect(); return { k: r.width / 210, x: r.left, y: r.top }; };
      const foot = (el, g) => { const r = el.getBoundingClientRect(); return { x: (r.left - g.x) / g.k, y: (r.top - g.y) / g.k, w: r.width / g.k, h: r.height / g.k }; };
      const near = (a, b) => ['x', 'y', 'w', 'h'].every((p) => Math.abs(a[p] - b[p]) <= 0.5);
      for (const [list, mirror] of [[sheets, false], [backs, true]]) {
        for (const sheet of list) {
          const g = mmOf(sheet);
          [...sheet.querySelectorAll('.qr-card')].forEach((card, i) => {
            const s = slots[i];
            const want = { x: mirror ? 210 - s.x - s.w : s.x, y: s.y, w: s.w, h: s.h };
            const got = foot(card, g);
            assert(near(got, want), `${layout} ${mirror ? 'back' : 'front'} card ${i}: ${JSON.stringify(got)} vs ${JSON.stringify(want)}`);
            if (!mirror) {
              const q = card.querySelector('.qr-code, svg');
              const qr = foot(q, g);
              assert(qr.x >= got.x - 0.5 && qr.y >= got.y - 0.5 && qr.x + qr.w <= got.x + got.w + 0.5 && qr.y + qr.h <= got.y + got.h + 0.5, `${layout} card ${i}: QR clipped`);
              const own = card.style.width;
              assertEqual(own, `${L.cardW}mm`, `${layout} card laid out at its own width`);
            }
          });
        }
      }
      if (layout === 'std-p') assert(slots.some((s) => s.rot === 90), 'std-p has turned slots');
    }
    } finally { css.remove(); }
  });
});
