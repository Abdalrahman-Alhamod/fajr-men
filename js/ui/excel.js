// Excel (.xlsx) export of the reports, via the vendored SheetJS `XLSX` global. Sheets are right-to-left,
// with column widths; digits stay Latin. The file is shared (phones) or downloaded.

import { summarySheet, gridSheet, logSheet, studentSheet, reportTitle } from '../core/report.js';
import { shareOrDownload, fileSafe } from './share.js';
import { toLatinDigits } from '../core/format.js';

export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const lib = () => {
  if (!globalThis.XLSX) throw new Error('مكتبة Excel غير محمّلة');
  return globalThis.XLSX;
};

/**
 * rows → worksheet with column widths. `titled`: rows[0] is a one-cell title row, merged across the table
 * (and given a taller row); `headerHeight` applies to the header row (the first row after any title).
 */
function sheet(rows, widths, { headerHeight, titled = false } = {}) {
  const ws = lib().utils.aoa_to_sheet(rows);
  const cols = Math.max(1, widths.length, ...rows.map((r) => r.length));
  ws['!cols'] = Array.from({ length: cols }, (_, i) => ({ wch: widths[Math.min(i, widths.length - 1)] }));
  const heights = [];
  if (titled) {
    ws['!merges'] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: cols - 1 } }];
    heights.push({ hpt: 26 });
  }
  if (headerHeight) heights[titled ? 1 : 0] = { hpt: headerHeight };
  if (heights.length) ws['!rows'] = heights;
  return ws;
}

function book(sheets) {
  const X = lib();
  const wb = X.utils.book_new();
  for (const [name, ws] of sheets) X.utils.book_append_sheet(wb, ws, name);
  wb.Workbook = { Views: [{ RTL: true }] };
  return wb;
}

/**
 * Workbook with الملخص / الجدول / السجل for `students` (already filtered by halaqa) over `range`; الملخص opens
 * with the title row «<mosque> — تقرير حضور الفجر — <label>» (Latin digits). Sheets are right-to-left.
 * @param {{students: import('../types.js').Student[], records: import('../types.js').Attendance[], range: import('../types.js').DateRange, today: string,
 *   offset?: number, mosqueName?: string, label?: string}} opts
 * @returns {object} SheetJS workbook
 */
export function buildFullWorkbook({ students, records, range, today, offset = 0, mosqueName = '', label = '' }) {
  const title = toLatinDigits(reportTitle(mosqueName, label)); // UI labels carry Arabic-Indic digits; Excel is Latin
  return book([
    ['الملخص', sheet(summarySheet(students, records, range, today, title), [10, 28, 22, 15, 13, 13, 11, 11, 9], { titled: true })],
    // Day headers hold both dates on two lines; the community build cannot set wrapText, so the column is
    // wide enough to show "2026-11-03 23 جمادى الأولى 1448" on one line where Excel does not wrap it.
    ['الجدول', sheet(gridSheet(students, records, range, today, offset), [10, 28, 22, 30], { headerHeight: 32 })],
    ['السجل', sheet(logSheet(students, records, range, offset), [14, 14, 8, 10, 28, 22, 9])],
  ]);
}

/**
 * Workbook with one sheet «تقرير» for a single student.
 * @param {{student: import('../types.js').Student, records: import('../types.js').Attendance[], range: import('../types.js').DateRange, today: string, offset?: number}} opts
 * @returns {object} SheetJS workbook
 */
export function buildStudentWorkbook({ student, records, range, today, offset = 0 }) {
  return book([['تقرير', sheet(studentSheet(student, records, range, today, offset), [32, 32])]]);
}

/**
 * "<prefix>-<label>.xlsx" with characters that are invalid in Windows file names removed.
 * @param {string} prefix
 * @param {string} label
 * @returns {string}
 */
export function excelName(prefix, label) {
  return `${[fileSafe(prefix), fileSafe(label)].filter(Boolean).join('-')}.xlsx`;
}

const toBlob = (wb) => new Blob([lib().write(wb, { type: 'array', bookType: 'xlsx', compression: true })], { type: XLSX_MIME });

async function save(wb, filename, title) {
  await shareOrDownload(toBlob(wb), filename, title);
}

/**
 * The full report as a File named رجال-الفجر-<label>.xlsx, built synchronously (so it can be shared within the
 * user's tap).
 * @param {{students: import('../types.js').Student[], records: import('../types.js').Attendance[], range: import('../types.js').DateRange, today: string,
 *   offset?: number, label?: string, mosqueName?: string}} opts
 * @returns {{{file: File, title: string}}}
 */
export function fullReportFile({ students, records, range, today, offset = 0, label = '', mosqueName = '' }) {
  const wb = buildFullWorkbook({ students, records, range, today, offset, mosqueName, label });
  return { file: new File([toBlob(wb)], excelName('رجال-الفجر', label), { type: XLSX_MIME }), title: `رجال الفجر — ${label}` };
}

/**
 * Build the full report and share/download it (see fullReportFile).
 * @param {Parameters<typeof fullReportFile>[0]} opts
 * @returns {Promise<void>}
 */
export async function exportFullReport(opts) {
  const { file, title } = fullReportFile(opts);
  await shareOrDownload(file, file.name, title);
}

/**
 * Build one student's report (حضور-<name>-<label>.xlsx) and share/download it.
 * @param {{student: import('../types.js').Student, records: import('../types.js').Attendance[], range: import('../types.js').DateRange, today: string, offset?: number, label?: string}} opts
 * @returns {Promise<void>}
 */
export function exportStudentReport({ student, records, range, today, offset = 0, label = '' }) {
  const wb = buildStudentWorkbook({ student, records, range, today, offset });
  return save(wb, excelName(`حضور-${student.name}`, label), `حضور ${student.name} — ${label}`);
}

export const TEMPLATE_NAME = 'نموذج-الطلاب.xlsx';
export const TEMPLATE_HEADERS = Object.freeze(['الاسم', 'الحلقة', 'هاتف ولي الأمر', 'تاريخ الميلاد']);

/**
 * The import template (views/student-import.js): one right-to-left sheet «الطلاب» with the four headers and
 * one example row. The example phone and date are text cells, so the leading 0 shows as typed.
 * @returns {object} SheetJS workbook
 */
export function buildTemplateWorkbook() {
  const ws = sheet([[...TEMPLATE_HEADERS], ['أحمد محمد علي', 'حلقة النور', '0501234567', '2012-05-14']], [28, 18, 18, 16]);
  for (const ref of ['C2', 'D2']) ws[ref].z = '@';
  return book([['الطلاب', ws]]);
}

/**
 * Share/download the import template نموذج-الطلاب.xlsx.
 * @returns {Promise<'shared'|'downloaded'|false>}
 */
export function downloadImportTemplate() {
  return shareOrDownload(toBlob(buildTemplateWorkbook()), TEMPLATE_NAME, 'نموذج الطلاب');
}
