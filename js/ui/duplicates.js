// Two live students sharing a name (spec §5.5): the notice at the top of the students list and on a student's
// page, and the resolve dialog («دمج» / «مختلفان»). The app never merges on its own.

import { h, icon, modal, toast } from './dom.js';
import { avatar } from './avatar.js';
import { canResolveDuplicates, isScanner } from './sync-gate.js';
import { listAttendance, mergeStudents } from '../data/repo.js';
import { toArabicDigits } from '../core/format.js';

export const NOTICE_TEXT = 'طالبان بالاسم نفسه: هل هما الشخص نفسه؟';
export const WAITING_TEXT = 'بانتظار قرار الجهاز الرئيسي';

/**
 * The notice for the duplicate groups (null when there are none). Its button opens the resolve dialog of the
 * group, or a list of the groups when there are several.
 * @param {import('../types.js').Student[][]} groups from core/names.duplicateGroups
 * @param {{onResolved?: (survivor: import('../types.js').Student|null) => void}} [opts]
 * @returns {HTMLElement|null}
 */
export function duplicatesNotice(groups, { onResolved } = {}) {
  if (!groups.length) return null;
  const open = async () => {
    const group = groups.length === 1 ? groups[0] : await pickGroup(groups);
    if (group) await resolveDuplicates(group, { onResolved });
  };
  return h('div', { class: 'notice notice-warn dup-notice', 'data-duplicates': String(groups.length) },
    icon('alert', 20),
    h('span', { class: 'grow' }, NOTICE_TEXT,
      groups.length > 1 ? h('span', { class: 'muted' }, ` (${toArabicDigits(groups.length)})`) : null),
    h('button', { type: 'button', class: 'btn btn-sm', 'data-action': 'resolve-duplicates', onClick: open }, 'مراجعة'));
}

function pickGroup(groups) {
  return modal({
    title: 'طلاب بالاسم نفسه',
    body: h('div', { class: 'dup-groups' }, groups.map((g, i) => h('button', {
      type: 'button', class: 'btn dup-group', 'data-group': String(i),
    }, h('span', { class: 'grow' }, g[0].name), h('span', { class: 'muted num' }, toArabicDigits(g.length))))),
    actions: [{ label: 'إغلاق', value: null, kind: 'ghost' }],
    onOpen(dialog, close) {
      for (const b of dialog.querySelectorAll('.dup-group')) b.addEventListener('click', () => close(b.dataset.group));
    },
  }).then((i) => (i == null ? null : groups[Number(i)]));
}

/**
 * The resolve dialog for the first two students of a group (sorted by createdAt), side by side. «دمج» merges
 * them (repo.mergeStudents); «مختلفان» opens the newer one's edit form to give it a distinct name. Without the
 * right to resolve (sync-gate), only the waiting note is shown.
 * @param {import('../types.js').Student[]} group
 * @param {{onResolved?: (survivor: import('../types.js').Student|null) => void}} [opts]
 * @returns {Promise<void>}
 */
export async function resolveDuplicates(group, { onResolved } = {}) {
  const [a, b] = group;
  const records = await listAttendance();
  const count = (s) => records.reduce((n, r) => n + (r.studentId === s.id ? 1 : 0), 0);
  const side = (s) => h('div', { class: 'dup-side' },
    avatar(s, 64),
    h('strong', { class: 'dup-name' }, s.name),
    h('span', null, s.halaqa || h('span', { class: 'faint' }, 'بدون حلقة')),
    h('span', { dir: 'ltr', class: 'num' }, s.parentPhone || '—'),
    h('span', { class: 'muted' }, 'الحضور: ', h('span', { class: 'num' }, toArabicDigits(count(s)))),
    h('span', { class: 'student-id', dir: 'ltr' }, s.id));
  const allowed = !isScanner() && canResolveDuplicates(); // a scanner never merges or renames
  const answer = await modal({
    title: 'طالبان بالاسم نفسه',
    body: [
      h('p', null, 'هل هما الشخص نفسه؟'),
      h('div', { class: 'dup-pair' }, side(a), side(b)),
      allowed
        ? h('p', { class: 'field-hint' }, '«دمج»: يصبحان طالباً واحداً ويُجمع حضورهما، وتبقى البطاقتان صالحتين. «مختلفان»: اكتب للطالب الثاني اسماً يميّزه.')
        : h('p', { class: 'notice' }, icon('info', 18), h('span', null, WAITING_TEXT)),
    ],
    actions: allowed
      ? [
        { label: 'إغلاق', value: null, kind: 'ghost' },
        { label: 'مختلفان', value: 'different', kind: 'plain' },
        { label: 'دمج', value: 'merge', kind: 'primary' },
      ]
      : [{ label: 'إغلاق', value: null, kind: 'ghost' }],
  });
  if (answer === 'different') {
    location.hash = `#/student/${encodeURIComponent(b.id)}/edit?rename=1`;
    return;
  }
  if (answer !== 'merge') return;
  try {
    const { survivor } = await mergeStudents(a.id, b.id);
    toast('تم الدمج', 'success');
    onResolved?.(survivor);
  } catch (err) {
    toast(err?.message || 'تعذّر الدمج', 'error');
  }
}
