import { test, assert, assertEqual } from './harness.js';
import { loadBrandMark } from '../../js/ui/board-canvas.js';
import { setPageTitle } from '../../js/ui/shell.js';
import { qrCard } from '../../js/views/cards.js';

test('setPageTitle uses the app name «رجال الفجر»', () => {
  const prev = document.title;
  try {
    setPageTitle('');
    assertEqual(document.title, 'رجال الفجر');
    setPageTitle('الطلاب');
    assertEqual(document.title, 'الطلاب · رجال الفجر');
  } finally { document.title = prev; }
});

test('qrCard header shows the new mark and «رجال الفجر»', () => {
  const card = qrCard({ id: 'AB12', name: 'طالب' }, 'جامع النور');
  const mark = card.querySelector('.qr-card-head img.brand-mark');
  assert(mark, 'brand mark image present');
  assert(mark.getAttribute('src').endsWith('icons/icon.svg'), 'mark uses icons/icon.svg');
  assert(card.querySelector('.qr-card-brand').textContent.startsWith('رجال الفجر'), 'brand text');
});

test('loadBrandMark resolves to a loaded image of icons/icon.svg (drawable on canvas)', async () => {
  const img = await loadBrandMark();
  assert(img && img.naturalWidth > 0, 'image loaded');
  assert(img.src.endsWith('/icons/icon.svg'), 'src is the app icon');
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d');
  ctx.drawImage(img, 0, 0, 64, 64);
  const px = ctx.getImageData(32, 6, 1, 1).data; // navy sky near the top
  assert(px[3] === 255 && px[2] > px[0], `navy pixel, got ${[...px]}`);
});
