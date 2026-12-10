// Student import (#/students/import): 1. choose an Excel or CSV file (or download the template); 2. the preview —
// the detected column mapping (changeable), a summary whose counts filter the rows, every row with its status and
// warnings; 3. «إضافة …» saves every new row in one transaction (repo.importStudents): all or nothing.
// Reading uses the vendored SheetJS global (first sheet only); checking the rows is core/student-import.js.

import { h, icon, mount, toast } from '../ui/dom.js';
import { onDataChange } from '../ui/shell.js';
import { announceDataChange } from '../ui/backup-flow.js';
import { downloadImportTemplate } from '../ui/excel.js';
import { listStudents, importStudents } from '../data/repo.js';
import { matchRoute } from '../routes.js';
import { todayYmd } from '../core/dates.js';
import { toArabicDigits, countLabel } from '../core/format.js';
import { isScanner, scannerOnlyCard } from '../ui/sync-gate.js';
import { cardsLinkFor, tabStore } from '../core/cards-new.js';
import {
  detectColumns, buildPreview, MAX_BYTES, STATUS_LABELS, DUPLICATE_HINT, ERR_TOO_BIG, ERR_UNREADABLE, ERR_TOO_MANY_ROWS,
} from '../core/student-import.js';

const STUDENTS = { one: 'طالب واحد', two: 'طالبان', few: 'طلاب', many: 'طالباً' };
const ADD = { one: 'طالب واحد', two: 'طالبين', few: 'طلاب', many: 'طالباً' }; // after «إضافة» (accusative)
const FIELDS = [['name', 'الاسم'], ['halaqa', 'الحلقة'], ['phone', 'هاتف ولي الأمر'], ['birth', 'تاريخ الميلاد']];
const STATUSES = ['new', 'exists', 'dup', 'noname'];
const BADGE = { new: 'badge-present', exists: 'badge-gold', dup: 'badge-gold', noname: 'badge-absent' };
const ERR_EMPTY = 'الملف لا يحتوي على صفوف';
// Column «letters» in abjad order (أ ب ج د … match A B C D …), Latin letters past the 28th column.
const ABJAD = ['أ', 'ب', 'ج', 'د', 'هـ', 'و', 'ز', 'ح', 'ط', 'ي', 'ك', 'ل', 'م', 'ن', 'س', 'ع', 'ف', 'ص', 'ق', 'ر', 'ش', 'ت', 'ث', 'خ', 'ذ', 'ض', 'ظ', 'غ'];
const ACCEPT = '.xlsx,.xls,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv';

/** «أ», «ب», … for a 0-based column index. */
export function columnLetter(i) {
  if (i < ABJAD.length) return ABJAD[i];
  let s = '';
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

const cellString = (c) => (c == null ? '' : String(typeof c === 'object' ? (c.w ?? c.v ?? '') : c).replace(/\s+/g, ' ').trim());

// ---------- reading ----------

const startsWith = (buf, bytes) => bytes.every((b, i) => buf[i] === b);

/** Text of a CSV: UTF-8 (BOM dropped), UTF-16 with a BOM, else the Arabic Windows code page; null when binary. */
function decodeText(buf) {
  let text = null;
  if (startsWith(buf, [0xFF, 0xFE])) text = new TextDecoder('utf-16le').decode(buf);
  else if (startsWith(buf, [0xFE, 0xFF])) text = new TextDecoder('utf-16be').decode(buf);
  else {
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch {
      try { text = new TextDecoder('windows-1256').decode(buf); } catch { text = null; }
    }
  }
  return text == null || text.includes('\u0000') ? null : text;
}

/**
 * The first sheet of a file as rows of SheetJS cells ({v, w, t}), indexed by the sheet's own row and column
 * (so row numbers and column letters match the file). Dates stay serial numbers (no cellDates: no timezone).
 * A CSV is read as text (raw), so a leading 0 or «+» survives. Legacy .xls (BIFF) is not in the mini build.
 * @param {File} file
 * @returns {Promise<Array<Array<{v: unknown, w?: string, t: string}|undefined>>>}
 * @throws {Error} ERR_TOO_BIG or ERR_UNREADABLE
 */
async function readRows(file) {
  if (file.size > MAX_BYTES) throw new Error(ERR_TOO_BIG);
  const X = globalThis.XLSX;
  let ws;
  try {
    const buf = new Uint8Array(await file.arrayBuffer());
    let wb;
    if (startsWith(buf, [0x50, 0x4B, 0x03, 0x04])) wb = X.read(buf, { type: 'array', sheets: 0, cellDates: false, cellFormula: false, cellHTML: false });
    else if (startsWith(buf, [0xD0, 0xCF, 0x11, 0xE0])) throw new Error('legacy xls');
    else {
      const text = decodeText(buf);
      if (text == null) throw new Error('binary');
      wb = X.read(text, { type: 'string', raw: true, cellDates: false });
    }
    ws = wb.Sheets[wb.SheetNames[0]];
  } catch (err) {
    console.warn('import: unreadable file', err);
    throw new Error(ERR_UNREADABLE);
  }
  const rows = [];
  if (!ws || !ws['!ref']) return rows;
  const range = X.utils.decode_range(ws['!ref']);
  for (const key of Object.keys(ws)) {
    if (key[0] === '!') continue;
    const cell = ws[key];
    if (!cell || cell.t === 'z' || cell.t === 'e') continue;
    const { r, c } = X.utils.decode_cell(key);
    if (r < 0 || c < 0 || r > range.e.r || c > range.e.c) continue;
    (rows[r] ||= [])[c] = { v: cell.v, w: cell.w, t: cell.t };
  }
  return Array.from(rows, (row) => row || []);
}

// ---------- the page ----------

export async function render(root) {
  if (isScanner()) { // a scanner device adds no students (app.js redraws this route when the role changes)
    root.append(h('section', { class: 'page import-page' }, scannerOnlyCard()));
    return;
  }
  let existing = await listStudents();
  const page = h('section', { class: 'page import-page' });
  root.append(page);

  // The file chosen: its rows, the column of each field, the header row and the checked rows.
  let file = null; // { name, rows, headerRow, map, columns }
  let preview = null; // { items, counts }
  let filter = null; // a status, or null for every row
  let mapOpen = false;
  let saving = false;
  let saveError = '';

  const input = h('input', { type: 'file', accept: ACCEPT, class: 'sr-only', tabindex: '-1', 'aria-hidden': 'true', 'data-import-file': '' });
  input.addEventListener('change', () => onFile());
  const pick = () => { if (!saving) input.click(); };

  function chooseStep(error = '') {
    file = null;
    preview = null;
    mount(page, input, h('div', { class: 'card card-hero import-intro' },
      h('span', { class: 'import-intro-icon', 'aria-hidden': 'true' }, icon('sheet', 28)),
      h('h2', { class: 'card-title' }, 'استيراد الطلاب من ملف'),
      h('p', null, 'طالب واحد في كل صف. عمود الاسم مطلوب، والحلقة وهاتف ولي الأمر وتاريخ الميلاد اختيارية.'),
      h('p', { class: 'muted' }, 'يُفضّل أن يكون الصف الأول عناوين الأعمدة (الاسم، الحلقة…)، وليس شرطاً.'),
      error ? h('p', { class: 'notice notice-warn import-error', role: 'alert', 'data-import-error': '' }, icon('alert', 20), h('span', null, error)) : null,
      h('div', { class: 'import-intro-actions' },
        h('button', { type: 'button', class: 'btn btn-primary btn-lg', 'data-import-choose': '', onClick: pick }, icon('upload'), 'اختيار ملف'),
        h('button', { type: 'button', class: 'btn btn-ghost', 'data-import-template': '', onClick: onTemplate }, icon('download', 20), 'تنزيل نموذج')),
      h('p', { class: 'field-hint' }, 'ملف Excel ‏(xlsx) أو CSV، حتى ٥ ميغابايت و٢٠٠٠ صف. تُقرأ الورقة الأولى فقط.')));
  }

  async function onTemplate() {
    try { await downloadImportTemplate(); } catch (err) {
      console.error(err);
      toast('تعذّر إنشاء النموذج', 'error');
    }
  }

  async function onFile() {
    const f = input.files && input.files[0];
    input.value = '';
    if (!f || saving) return;
    page.setAttribute('aria-busy', 'true');
    try {
      const rows = await readRows(f);
      if (!rows.some((r) => r.some((c) => cellString(c)))) throw new Error(ERR_EMPTY);
      const { headerRow, map } = detectColumns(rows);
      const next = { name: f.name, rows, headerRow, map, columns: columnsOf(rows, headerRow) };
      preview = check(next); // throws ERR_TOO_MANY_ROWS
      file = next;
      filter = null;
      mapOpen = map.name < 0;
      saveError = '';
      previewStep();
    } catch (err) {
      const known = [ERR_TOO_BIG, ERR_UNREADABLE, ERR_TOO_MANY_ROWS, ERR_EMPTY].includes(err?.message);
      if (!known) console.error(err);
      chooseStep(known ? err.message : ERR_UNREADABLE);
    } finally {
      page.removeAttribute('aria-busy');
    }
  }

  /** The preview of `f` (null while no name column is chosen). */
  function check(f) {
    return f.map.name < 0 ? null : buildPreview(f.rows, f.map, f.headerRow, existing, todayYmd());
  }

  // Columns that hold something, each with a sample: its header, else its first value.
  function columnsOf(rows, headerRow) {
    const width = rows.reduce((m, r) => Math.max(m, r.length), 0);
    const out = [];
    for (let i = 0; i < width; i++) {
      const head = headerRow >= 0 ? cellString(rows[headerRow][i]) : '';
      let sample = head;
      for (let r = headerRow + 1; !sample && r < rows.length; r++) sample = cellString(rows[r][i]);
      if (!sample) continue;
      out.push({ index: i, sample: sample.length > 24 ? sample.slice(0, 23) + '…' : sample });
    }
    return out;
  }

  // ---------- step 2 ----------

  function previewStep() {
    const { map } = file;
    const line = map.name < 0
      ? h('span', { class: 'import-map-missing' }, 'لم يُعرف عمود الاسم')
      : FIELDS.filter(([f]) => map[f] >= 0).map(([f, label], i) => [i ? ' · ' : '',
        h('span', { class: 'import-map-pair' }, `${label}: العمود ${columnLetter(map[f])}`)]).flat();
    const fieldsBox = h('div', { class: 'import-map-fields', id: 'import-map-fields', hidden: !mapOpen },
      FIELDS.map(([f, label]) => h('label', { class: 'field' },
        h('span', { class: 'field-label' }, label),
        h('select', {
          class: 'input', 'data-map-field': f,
          onChange: (e) => setColumn(f, Number(e.currentTarget.value)),
        },
        h('option', { value: '-1', selected: map[f] < 0 }, '—'),
        file.columns.map((c) => h('option', { value: String(c.index), selected: map[f] === c.index }, `العمود ${columnLetter(c.index)} — ${c.sample}`))))));
    const toggle = h('button', {
      type: 'button', class: 'btn btn-sm btn-ghost import-map-toggle', 'aria-expanded': String(mapOpen), 'aria-controls': 'import-map-fields',
      onClick: () => {
        mapOpen = !mapOpen;
        fieldsBox.hidden = !mapOpen;
        toggle.setAttribute('aria-expanded', String(mapOpen));
      },
    }, 'تغيير');
    const head = h('div', { class: 'card import-head' },
      h('p', { class: 'import-file' }, icon('sheet', 18), h('bdi', { class: 'import-file-name' }, file.name)),
      h('div', { class: 'import-map', 'data-import-map': '' },
        h('p', { class: 'import-map-line' }, h('span', null, line), toggle),
        fieldsBox),
      saveError ? h('p', { class: 'notice notice-warn', role: 'alert', 'data-import-save-error': '' }, icon('alert', 20), h('span', null, saveError)) : null);
    const again = h('button', { type: 'button', class: 'btn', 'data-import-again': '', onClick: pick }, icon('upload', 20), 'اختيار ملف آخر');

    if (!preview) {
      mount(page, input, head,
        h('p', { class: 'notice notice-warn', role: 'status', 'data-import-noname': '' }, icon('info', 20),
          h('span', null, 'لم نجد عمود الاسم في الملف. اختر عمود الاسم من القوائم أعلاه لعرض المعاينة.')),
        h('div', { class: 'toolbar' }, again));
      return;
    }

    const { counts } = preview;
    const skipped = counts.exists + counts.dup + counts.noname;
    const summary = h('p', { class: 'import-summary', 'data-import-summary': '', 'aria-live': 'polite' },
      (counts.new ? `سيُضاف ${countLabel(counts.new, STUDENTS)}` : 'لن يُضاف أي طالب')
      + (skipped ? ` · يُتخطّى ${toArabicDigits(skipped)}` : ''));
    const chips = STATUSES.filter((s) => counts[s]).map((s) => h('button', {
      type: 'button', class: 'chip', 'data-import-status': s, 'aria-pressed': String(filter === s),
      onClick: () => { filter = filter === s ? null : s; paintChips(); paintList(); },
    }, STATUS_LABELS[s], h('span', { class: 'chip-count num' }, ` (${toArabicDigits(counts[s])})`)));
    const paintChips = () => { for (const c of chips) c.setAttribute('aria-pressed', String(c.dataset.importStatus === filter)); };
    const confirm = h('button', {
      type: 'button', class: 'btn btn-primary', 'data-import-confirm': '', disabled: !counts.new, onClick: () => onConfirm(confirm),
    }, counts.new ? `إضافة ${countLabel(counts.new, ADD)}` : 'إضافة ٠ طالب');
    const listHost = h('div');

    function paintList() {
      const shown = filter ? preview.items.filter((it) => it.status === filter) : preview.items;
      mount(listHost, h('ul', { class: 'list import-list' }, shown.map(row)));
    }

    mount(page, input, head,
      h('div', { class: 'import-summary-box' },
        summary,
        h('div', { class: 'chips', role: 'group', 'aria-label': 'تصفية حسب الحالة' }, chips),
        h('div', { class: 'toolbar import-actions' }, confirm, again)),
      listHost);
    paintList();
  }

  function row(it) {
    const notes = [];
    if (it.status === 'exists' || it.status === 'dup') notes.push(h('span', { class: 'import-note' }, DUPLICATE_HINT));
    for (const w of it.warnings) notes.push(h('span', { class: 'field-warn' }, icon('alert', 14), w));
    return h('li', { class: 'import-row', 'data-import-row': it.status },
      h('span', { class: 'import-num num', title: 'رقم الصف في الملف' }, toArabicDigits(it.row)),
      h('span', { class: 'list-main' },
        h('span', { class: ['list-title import-name', !it.name && 'faint'] }, it.name || '—'),
        it.halaqa ? h('span', { class: 'list-sub' }, it.halaqa) : null,
        notes.length ? h('span', { class: 'import-notes' }, notes) : null),
      h('span', { class: ['badge', BADGE[it.status]] }, STATUS_LABELS[it.status]));
  }

  function setColumn(field, index) {
    const map = { ...file.map };
    if (index >= 0) for (const [f] of FIELDS) if (f !== field && map[f] === index) map[f] = -1; // one field per column
    map[field] = index;
    file = { ...file, map };
    preview = check(file);
    filter = null;
    saveError = '';
    previewStep();
    page.querySelector(`select[data-map-field="${field}"]`)?.focus({ preventScroll: true });
  }

  async function onConfirm(btn) {
    if (saving || !preview) return;
    const items = preview.items.filter((it) => it.status === 'new')
      .map(({ name, halaqa, parentPhone, birthDate }) => ({ name, halaqa, parentPhone, birthDate }));
    if (!items.length) return;
    saving = true;
    btn.disabled = true;
    btn.setAttribute('aria-busy', 'true');
    btn.textContent = 'جارٍ الإضافة…';
    try {
      const made = await importStudents(items);
      announceDataChange();
      // Sticky, so «طباعة بطاقاتهم» can still be used on the list; it goes once used or once the user leaves the list.
      const done = toast(`أُضيف ${countLabel(made.length, STUDENTS)}`, 'success', {
        sticky: true,
        // only the students just imported (a long list goes through session storage: core/cards-new cardsLinkFor)
        action: { label: 'طباعة بطاقاتهم', onClick: () => { done.remove(); location.hash = cardsLinkFor(made.map((s) => s.id), tabStore()); } },
      });
      const onLeave = () => {
        if (matchRoute(location.hash).route?.path === '/students') return;
        done.remove();
        window.removeEventListener('hashchange', onLeave);
      };
      window.addEventListener('hashchange', onLeave);
      location.hash = '#/students';
    } catch (err) {
      console.error(err);
      saveError = err?.message || 'تعذّر الحفظ — لم يُضف أي طالب';
      toast(saveError, 'error');
      // Show the rows against the students as they are now (e.g. one just pulled from another phone).
      try { existing = await listStudents(); } catch (e) { console.error(e); }
      preview = check(file);
      if (page.isConnected) previewStep();
    } finally {
      saving = false;
    }
  }

  // Students pulled from the other phones meanwhile: check the rows again.
  onDataChange(async () => {
    existing = await listStudents();
    if (!file || saving) return;
    preview = check(file);
    previewStep();
  }, { busy: () => saving, el: page });

  chooseStep();
}
