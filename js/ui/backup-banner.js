// Backup reminder banner: shown when there is attendance and no backup in the last 7 days.
// Dismissing hides it for this session (this instance) only. The shell suppresses it where it must never show (the
// scan screen at dawn, and a «ماسح» device: the group's data lives on the main); lifting that shows it again when due.

import { h, icon, toast } from './dom.js';
import { getSettings, listAttendance } from '../data/repo.js';
import { shouldRemindBackup } from '../core/backup.js';
import { backupNow } from './backup-flow.js';

export const TEXT_NEVER = 'لم تُحفظ أي نسخة احتياطية بعد';
export const TEXT_STALE = 'مضى أكثر من ٧ أيام على آخر نسخة احتياطية';

/**
 * Backup reminder banner. Insert `el` where it belongs and call `check()` after data changes; dismissing
 * hides it for this session. `setSuppressed(true)` hides it until `setSuppressed(false)` (which checks again).
 * @returns {{el: HTMLElement, check: () => Promise<void>, setSuppressed: (on: boolean) => void}}
 */
export function createBackupBanner() {
  let dismissed = false;
  let suppressed = false;
  let due = false; // the last check's answer: shown again at once when the suppression lifts
  let busy = false;
  let seq = 0;

  const text = h('p', { class: 'backup-banner-text' });
  const nowBtn = h('button', {
    type: 'button', class: 'btn btn-sm btn-primary', 'data-act': 'banner-backup',
    onClick: async () => {
      if (busy) return;
      busy = true;
      nowBtn.setAttribute('aria-busy', 'true');
      try {
        if (await backupNow()) toast('تم حفظ النسخة الاحتياطية', 'success');
      } catch (err) {
        console.error(err);
        toast('تعذّر إنشاء النسخة الاحتياطية', 'error');
      } finally {
        busy = false;
        nowBtn.removeAttribute('aria-busy');
        check();
      }
    },
  }, icon('download'), 'نسخ الآن');
  const el = h('div', { id: 'backup-banner', class: 'backup-banner', role: 'region', 'aria-label': 'تذكير بالنسخ الاحتياطي', hidden: true },
    h('div', { class: 'backup-banner-inner' },
      h('span', { class: 'backup-banner-icon', 'aria-hidden': 'true' }, icon('alert', 20)),
      text,
      nowBtn,
      h('button', {
        type: 'button', class: 'btn btn-icon btn-ghost backup-banner-close', 'data-act': 'banner-dismiss',
        'aria-label': 'إخفاء التذكير', title: 'إخفاء',
        onClick: () => { dismissed = true; seq++; el.hidden = true; },
      }, icon('x'))));

  async function check() {
    if (dismissed) { el.hidden = true; return; }
    const id = ++seq;
    try {
      const [settings, records] = await Promise.all([getSettings(), listAttendance()]);
      if (id !== seq || dismissed) return;
      due = shouldRemindBackup({ lastBackupAt: settings.lastBackupAt, attendanceCount: records.length, now: Date.now() });
      text.textContent = Number.isFinite(settings.lastBackupAt) ? TEXT_STALE : TEXT_NEVER;
      el.hidden = !due || suppressed;
    } catch (err) {
      console.error('backup reminder check failed', err);
    }
  }

  function setSuppressed(on) {
    const next = !!on;
    if (next === suppressed) return;
    suppressed = next;
    if (suppressed) { el.hidden = true; return; }
    if (!dismissed) { el.hidden = !due; check(); } // the last answer at once, then a fresh one
  }

  return { el, check, setSuppressed };
}
