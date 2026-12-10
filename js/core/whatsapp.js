// WhatsApp sharing, pure part: wa.me links, phone numbers in international form, message templates with
// {placeholders}, and the Arabic message texts sent from the daily report, honor boards, reports and the
// student page. No DOM, no network: WhatsApp is only a share target (see js/ui/whatsapp-share.js).

import { toArabicDigits, toLatinDigits, countLabel, formatPercent } from './format.js';
import { reportTitle } from './report.js';

/** Product name, used where the mosque has no name yet. */
const APP_NAME = 'رجال الفجر';
const ALL_STUDENTS = 'جميع الطلاب';
const STUDENTS = { one: 'طالب واحد', two: 'طالبان', few: 'طلاب', many: 'طالباً' };
const PARTICIPANTS = { one: 'مشارك واحد', two: 'مشاركان', few: 'مشاركين', many: 'مشاركاً' };
const DAYS = { one: 'يوم واحد', two: 'يومان', few: 'أيام', many: 'يوماً' };
const MEDALS = ['🥇', '🥈', '🥉'];

/** Lists in a message (present students, participants) stop after this many names: «… و٢٠ آخرون». */
export const MAX_LIST = 100;
/**
 * Longest wa.me link the app builds. Arabic text grows ~6× when URL-encoded, and some phones / redirects fail
 * with very long links (HTTP 414), so list messages drop names from the end («… و٢٠ آخرون») to fit; the image
 * sent with them carries the full list.
 */
export const MAX_LINK_CHARS = 4000;
// 'https://wa.me/' + up to 15 digits + '?text=' — the room the text itself must leave.
const LINK_OVERHEAD = 'https://wa.me/'.length + 15 + '?text='.length;
const MAX_TEXT_ENCODED = MAX_LINK_CHARS - LINK_OVERHEAD;
const encodedLength = (t) => encodeURIComponent(t).length;

/** Longest message template kept in settings / accepted from a backup file. */
export const MAX_TEMPLATE_CHARS = 1000;

// ---------------------------------------------------------------- links & phone numbers ----------------

/**
 * wa.me link: «https://wa.me/<digits>?text=…» (a chat with that number) or «https://wa.me/?text=…»
 * (WhatsApp asks which chat or group).
 * @param {{phone?: string, text?: string}} [opts] phone: international digits (see toIntlPhone)
 * @returns {string}
 */
export function waLink({ phone = '', text = '' } = {}) {
  const digits = String(phone ?? '').replace(/\D/g, '');
  const t = String(text ?? '');
  return `https://wa.me/${digits}${t ? `?text=${encodeURIComponent(t)}` : ''}`;
}

/**
 * The number with Latin digits and no separators («+9665…», «05…»), or null when it holds anything but
 * digits, spaces, dashes, dots, slashes, parentheses, direction marks and one leading «+».
 * @param {unknown} raw
 * @returns {string|null}
 */
export function cleanPhone(raw) {
  const s = toLatinDigits(raw ?? '').replace(/[\s\-().\/‎‏‪-‮⁦-⁩]/g, '');
  return /^\+?\d+$/.test(s) ? s : null;
}

const INTL = /^[1-9]\d{7,14}$/; // E.164: up to 15 digits, country codes never start with 0
// Heuristic for a number written without +, 00 or a trunk 0 when NO country code is configured: national
// significant numbers are at most 10 digits almost everywhere, so ≥ 11 digits is taken as already
// international (e.g. «966501234567»); shorter ones need the country code. With a code configured, a bare
// number is international only if it already starts with that code (and is ≥ 11 digits); else it is prefixed.
const MIN_BARE_INTL = 11;
// Countries whose numbers keep a leading 0 after the country code (Italy: +39 06…).
const KEEPS_ZERO = new Set(['39']);

/**
 * '' (empty), the code as 1–4 digits («+966», «00966», «٩٦٦» → '966'), or null when it cannot be a country
 * calling code.
 * @param {unknown} raw
 * @returns {string|null}
 */
export function normalizeCountryCode(raw) {
  const s = toLatinDigits(raw ?? '').replace(/\s/g, '');
  if (!s) return '';
  const digits = s.replace(/^(\+|00)/, '');
  return /^[1-9]\d{0,3}$/.test(digits) ? digits : null;
}

/**
 * True for the stored form of settings.countryCode: '' or 1–4 digits not starting with 0.
 * @param {unknown} v
 * @returns {boolean}
 */
export function isValidCountryCode(v) {
  return v === '' || (typeof v === 'string' && /^[1-9]\d{0,3}$/.test(v));
}

/**
 * True when `raw` is a local number (leading 0, or short without +/00) that needs the country code.
 * @param {unknown} raw
 * @returns {boolean}
 */
export function needsCountryCode(raw) {
  const s = cleanPhone(raw);
  if (!s || s.startsWith('+') || s.startsWith('00')) return false;
  return s.startsWith('0') || s.length < MIN_BARE_INTL;
}

/**
 * International digits for wa.me («966501234567») or null when impossible. Accepts «+966 50 …», «00966…», a
 * local «05…» (trunk 0 replaced by the country code), a national number without the trunk 0 (country code
 * prepended) and bare international digits; Arabic-Indic digits work too.
 * @param {unknown} raw
 * @param {string} [countryCode]
 * @returns {string|null}
 */
export function toIntlPhone(raw, countryCode) {
  const s = cleanPhone(raw);
  if (!s) return null;
  const cc = normalizeCountryCode(countryCode);
  let intl;
  if (s.startsWith('+')) intl = s.slice(1);
  else if (s.startsWith('00')) intl = s.slice(2);
  else if (s.startsWith('0')) {
    if (!cc) return null;
    intl = cc + s.slice(1);
  } else if (cc) {
    intl = s.startsWith(cc) && s.length >= MIN_BARE_INTL ? s : cc + s;
  } else if (s.length >= MIN_BARE_INTL) intl = s;
  else return null;
  // «+966 05…» / «966 05…»: the trunk 0 written after the configured country code is dropped.
  if (cc && !KEEPS_ZERO.has(cc) && intl.startsWith(cc + '0')) intl = cc + intl.slice(cc.length + 1);
  return INTL.test(intl) ? intl : null;
}

// ---------------------------------------------------------------- templates --------------------------------

/** Placeholder → what it stands for (settings help chips). */
export const PLACEHOLDERS = Object.freeze({
  'اسم_الطالب': 'اسم الطالب',
  'اسم_المسجد': 'اسم المسجد',
  'التاريخ': 'التاريخ',
  'الفترة': 'الفترة',
  'عدد_الحضور': 'عدد الحضور',
  'عدد_الغياب': 'عدد الغياب',
  'النسبة': 'نسبة الحضور',
  'الحلقة': 'الحلقة',
});

/** Editable templates, in the order shown in settings (the group message first: groups are the main target). */
export const TEMPLATE_KEYS = ['groupDaily', 'parentAbsent', 'parentPresent', 'parentReport'];

export const DEFAULT_TEMPLATES = Object.freeze({
  groupDaily: '*حضور صلاة الفجر — {اسم_المسجد}*\n{التاريخ}',
  parentAbsent: 'السلام عليكم ورحمة الله وبركاته،\nولي أمر الطالب {اسم_الطالب} حفظكم الله،\n'
    + 'نفيدكم بأن ابنكم لم يحضر صلاة الفجر في {اسم_المسجد} يوم {التاريخ}.\n'
    + 'نرجو حثّه على المحافظة عليها، وفقه الله.',
  parentPresent: 'السلام عليكم ورحمة الله وبركاته،\nولي أمر الطالب {اسم_الطالب} حفظكم الله،\n'
    + 'يسرّنا إبلاغكم بأن ابنكم حضر صلاة الفجر في {اسم_المسجد} يوم {التاريخ}.\n'
    + 'بارك الله فيه وجعله من رجال الفجر.',
  parentReport: 'السلام عليكم ورحمة الله وبركاته،\nولي أمر الطالب {اسم_الطالب} حفظكم الله،\n'
    + 'تقرير حضوره لصلاة الفجر في {اسم_المسجد} — {الفترة}:\n'
    + 'الحضور: {عدد_الحضور}\nالغياب: {عدد_الغياب}\nالنسبة: {النسبة}\n'
    + 'شاكرين لكم متابعتكم.',
});

/** Settings labels and the placeholders each template understands. */
export const TEMPLATE_INFO = Object.freeze({
  groupDaily: {
    label: 'رأس رسالة الحضور اليومي',
    hint: 'أول سطور رسالة «تقرير اليوم» للمجموعة؛ يليها العدد وأسماء الحاضرين تلقائياً.',
    placeholders: ['اسم_المسجد', 'التاريخ', 'الحلقة', 'عدد_الحضور', 'عدد_الغياب'],
  },
  parentAbsent: {
    label: 'ولي الأمر — غياب',
    hint: 'التاريخ: آخر يوم غاب فيه الطالب.',
    placeholders: ['اسم_الطالب', 'التاريخ', 'اسم_المسجد', 'الحلقة'],
  },
  parentPresent: {
    label: 'ولي الأمر — حضور',
    hint: 'التاريخ: آخر يوم حضر فيه الطالب.',
    placeholders: ['اسم_الطالب', 'التاريخ', 'اسم_المسجد', 'الحلقة'],
  },
  parentReport: {
    label: 'ولي الأمر — تقرير الشهر',
    hint: 'الفترة: الشهر المعروض في روزنامة الطالب.',
    placeholders: ['اسم_الطالب', 'الفترة', 'عدد_الحضور', 'عدد_الغياب', 'النسبة', 'اسم_المسجد', 'الحلقة'],
  },
});

const own = (o, k) => o != null && Object.prototype.hasOwnProperty.call(o, k);

/**
 * Replace every {key} that `vars` defines (not null/undefined) by its value as plain text. Unknown
 * placeholders stay as written; values are never expanded again.
 * @param {string} tpl
 * @param {Record<string, unknown>} [vars]
 * @returns {string}
 */
export function fillTemplate(tpl, vars = {}) {
  return String(tpl ?? '').replace(/\{([^{}\s]+)\}/g, (m, key) => (own(vars, key) && vars[key] != null ? String(vars[key]) : m));
}

/**
 * The four templates for these settings: the user's (settings.messageTemplates) where set, else the defaults.
 * @param {{messageTemplates?: import('../types.js').MessageTemplates|null}|null|undefined} settings
 * @returns {Required<import('../types.js').MessageTemplates>}
 */
export function templatesOf(settings) {
  const custom = settings?.messageTemplates;
  const out = {};
  for (const k of TEMPLATE_KEYS) {
    const v = own(custom, k) ? custom[k] : null;
    out[k] = typeof v === 'string' && v.trim() ? v : DEFAULT_TEMPLATES[k];
  }
  return out;
}

/**
 * True when the user changed template `key` from its default.
 * @param {{messageTemplates?: import('../types.js').MessageTemplates|null}|null|undefined} settings
 * @param {string} key
 * @returns {boolean}
 */
export function isTemplateSet(settings, key) {
  const v = settings?.messageTemplates?.[key];
  return typeof v === 'string' && !!v.trim() && v.trim() !== DEFAULT_TEMPLATES[key];
}

/**
 * The object stored as settings.messageTemplates: only known keys holding a non-empty string that differs
 * from the default, trimmed and cut to MAX_TEMPLATE_CHARS (so «reset» = key removed).
 * @param {unknown} obj
 * @returns {import('../types.js').MessageTemplates}
 */
export function cleanTemplates(obj) {
  const out = {};
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return out;
  for (const k of TEMPLATE_KEYS) {
    const v = own(obj, k) ? obj[k] : null;
    if (typeof v !== 'string') continue;
    const t = v.trim().slice(0, MAX_TEMPLATE_CHARS);
    if (t && t !== DEFAULT_TEMPLATES[k]) out[k] = t;
  }
  return out;
}

// ---------------------------------------------------------------- message texts ----------------------------

/**
 * «يوم واحد» · «يومان» · «٥ أيام» · «١٢ يوماً» · «٠ يوم».
 * @param {number} n
 * @returns {string}
 */
export function daysLabel(n) {
  return n === 0 ? `${toArabicDigits(0)} يوم` : countLabel(n, DAYS);
}

const isAll = (label) => !label || label === ALL_STUDENTS;

/**
 * fitList(build, items, line) → build(listLines) with as many list lines as fit: at most MAX_LIST items, and
 * fewer if the URL-encoded text would exceed the wa.me link budget; dropped items become «… و٧ آخرون».
 * `line(item, index)` renders one item; `build(lines)` returns the whole message around the list. `allNames`: every
 * item, no limit (the text then travels with the share sheet; a too-long wa.me link is avoided by whatsapp-share).
 */
function fitList(build, items, line, allNames = false) {
  const make = (k) => build([...items.slice(0, k).map(line), ...(items.length > k ? [`… و${toArabicDigits(items.length - k)} آخرون`] : [])]);
  if (allNames) return make(items.length); // Settings → «كل الأسماء في رسالة واتساب»: the whole list, never shortened
  const max = Math.min(items.length, MAX_LIST);
  const full = make(max);
  if (encodedLength(full) <= MAX_TEXT_ENCODED) return full;
  let lo = 0, hi = max - 1; // largest k that fits (k = 0 always yields the shortest text)
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (encodedLength(make(mid)) <= MAX_TEXT_ENCODED) lo = mid; else hi = mid - 1;
  }
  return make(lo);
}

/**
 * Group message for one day: the «groupDaily» header template, «حضر ١٨ من ٢٥ (٧٢٪)», how many were absent,
 * then the numbered names of those present (shortened to fit a wa.me link). Absentees are counted but never
 * named (group privacy).
 * @param {{template?: string, mosqueName?: string, dateLabel?: string, filterLabel?: string, present?: string[],
 *   absent?: string[], total?: number, allNames?: boolean}} [opts] present/absent: student names; allNames: no shortening
 * @returns {string}
 */
export function dailySummaryText({ template, mosqueName = '', dateLabel = '', filterLabel = '', present = [], absent = [], total, allNames = false } = {}) {
  const n = present.length;
  const all = total ?? n + absent.length;
  const head = fillTemplate(typeof template === 'string' && template.trim() ? template : DEFAULT_TEMPLATES.groupDaily, {
    'اسم_المسجد': mosqueName || APP_NAME,
    'التاريخ': dateLabel,
    'الحلقة': filterLabel || ALL_STUDENTS,
    'عدد_الحضور': toArabicDigits(n),
    'عدد_الغياب': toArabicDigits(absent.length),
  }).trim();
  const count = `حضر *${toArabicDigits(n)}* من ${toArabicDigits(all)} (${formatPercent(all ? n / all : null)})${isAll(filterLabel) ? '' : ` · ${filterLabel}`}`;
  const lines = [head, '', count, absent.length ? `غاب ${countLabel(absent.length, STUDENTS)}` : 'لم يغب أحد — ما شاء الله'];
  if (!n) return lines.join('\n');
  return fitList((list) => [...lines, '', '*الحاضرون:*', ...list, '', 'تقبّل الله منهم.'].join('\n'),
    present, (name, i) => `${toArabicDigits(i + 1)}. ${name}`, allNames);
}

/**
 * Honor board as text. kind 'participants': «• name» lines; kind 'top': ranked lines with medals for the
 * first three ranks and the number of days.
 * @param {{kind?: 'participants'|'top', mosqueName?: string, periodLabel?: string, filterLabel?: string,
 *   entries?: {name: string, rank?: number, count?: number}[], allNames?: boolean}} [opts] allNames: no shortening
 * @returns {string}
 */
export function honorText({ kind = 'participants', mosqueName = '', periodLabel = '', filterLabel = '', entries = [], allNames = false } = {}) {
  const top = kind === 'top';
  const lines = [
    `*لوحة الشرف${mosqueName ? ` — ${mosqueName}` : ''}*`,
    top ? 'الأكثر حضوراً لصلاة الفجر' : 'المشاركون في صلاة الفجر',
    `${periodLabel}${isAll(filterLabel) ? '' : ` · ${filterLabel}`}`,
    '',
  ];
  if (top) {
    return fitList((list) => [...lines, ...list, '', 'بارك الله في مواظبتهم.'].join('\n'), entries,
      (e) => `${e.rank <= 3 ? MEDALS[e.rank - 1] + ' ' : ''}${toArabicDigits(e.rank)}. ${e.name} — ${daysLabel(e.count)}`, allNames);
  }
  return fitList((list) => [...lines, `*${countLabel(entries.length, PARTICIPANTS)}:*`, ...list, '', 'تقبّل الله منهم.'].join('\n'),
    entries, (e) => `• ${e.name}`, allNames);
}

/**
 * One student's attendance over a period (student page «إرسال عبر واتساب»).
 * @param {{name?: string, halaqa?: string, mosqueName?: string, periodLabel?: string, presentCount?: number,
 *   absentCount?: number, rate?: number|null, longestStreak?: number}} [opts]
 * @returns {string}
 */
export function studentReportText({ name = '', halaqa = '', mosqueName = '', periodLabel = '', presentCount = 0, absentCount = 0, rate = null, longestStreak = 0 } = {}) {
  const lines = [
    '*تقرير حضور صلاة الفجر*',
    `الطالب: ${name}`,
    `الحلقة: ${halaqa || 'بدون حلقة'}`,
    `الفترة: ${periodLabel}`,
    `الحضور: ${daysLabel(presentCount)}`,
    `الغياب: ${daysLabel(absentCount)}`,
    `النسبة: ${formatPercent(rate)}`,
  ];
  if (longestStreak > 0) lines.push(`أطول مواظبة: ${daysLabel(longestStreak)}`);
  if (mosqueName) lines.push('', mosqueName);
  return lines.join('\n');
}

/**
 * Reports page summary (sent with the Excel file as its caption, or alone): title, students, session days,
 * average attendance and the three students with the most days (ties share a medal).
 * @param {{mosqueName?: string, periodLabel?: string, filterLabel?: string, studentCount?: number,
 *   sessionCount?: number, rate?: number|null, top?: {name: string, count: number}[], withFile?: boolean}} [opts]
 * @returns {string}
 */
export function reportSummaryText({ mosqueName = '', periodLabel = '', filterLabel = '', studentCount = 0, sessionCount = 0, rate = null, top = [], withFile = true } = {}) {
  const label = `${periodLabel}${isAll(filterLabel) ? '' : ` · ${filterLabel}`}`;
  const lines = [
    `*${reportTitle(mosqueName, label)}*`,
    '',
    `عدد الطلاب: ${toArabicDigits(studentCount)}`,
    `أيام التحضير: ${toArabicDigits(sessionCount)}`,
    `متوسط الحضور: ${formatPercent(rate)}`,
  ];
  // Competition ranking over the given (count-descending) list: ties share a medal, the next rank skips.
  const best = top.filter((t) => t.count > 0).slice(0, 3);
  const rankOf = (t) => 1 + best.filter((o) => o.count > t.count).length;
  if (best.length) lines.push('', '*الأكثر حضوراً:*', ...best.map((t) => `${MEDALS[rankOf(t) - 1]} ${t.name} — ${daysLabel(t.count)}`));
  if (withFile) lines.push('', '📎 مرفق ملف Excel بالتفاصيل.');
  return lines.join('\n');
}

const PARENT_KEYS = { absent: 'parentAbsent', present: 'parentPresent', report: 'parentReport' };

/**
 * Message to a student's parent from the matching template (`template` overrides the default; pass
 * templatesOf(settings)[key]).
 * @param {'absent'|'present'|'report'} kind
 * @param {{template?: string, studentName?: string, mosqueName?: string, dateLabel?: string, periodLabel?: string,
 *   presentCount?: number, absentCount?: number, rate?: number|null, halaqa?: string}} [vars]
 * @returns {string}
 * @throws {Error} for an unknown kind
 */
export function parentMessage(kind, { template, studentName = '', mosqueName = '', dateLabel = '', periodLabel = '', presentCount = 0, absentCount = 0, rate = null, halaqa = '' } = {}) {
  const key = PARENT_KEYS[kind];
  if (!key) throw new Error(`unknown parent message: ${kind}`);
  return fillTemplate(typeof template === 'string' && template.trim() ? template : DEFAULT_TEMPLATES[key], {
    'اسم_الطالب': studentName,
    'اسم_المسجد': mosqueName || 'المسجد',
    'التاريخ': dateLabel,
    'الفترة': periodLabel,
    'عدد_الحضور': daysLabel(presentCount),
    'عدد_الغياب': daysLabel(absentCount),
    'النسبة': formatPercent(rate),
    'الحلقة': halaqa || 'بدون حلقة',
  }).trim();
}

/**
 * A phone number as people in the mosque's country dial it: the configured country code becomes the trunk 0
 * («+963 944…» → «0944…»). Another country's number keeps its «+». '' when there is none.
 * @param {string} raw @param {string} countryCode
 * @returns {string}
 */
export function localPhone(raw, countryCode) {
  const s = cleanPhone(raw || '');
  if (!s) return '';
  const cc = normalizeCountryCode(countryCode);
  const intl = toIntlPhone(raw, countryCode);
  if (!intl) return s.startsWith('+') ? s : s.replace(/^00/, '+');
  if (cc && intl.startsWith(cc)) return '0' + intl.slice(cc.length);
  return s.startsWith('0') && !s.startsWith('00') ? s : '+' + intl;
}
