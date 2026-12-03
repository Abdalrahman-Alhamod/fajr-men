// Backups from the UI: "back up now", and the safeguard backup taken before destructive actions
// (reset attendance, replace-restore). Shared by the settings view and the reminder banner (app.js).

import { exportBackup, saveSettings } from '../data/repo.js';
import { backupFileName } from '../core/backup.js';
import { shareOrDownload } from './share.js';
import { modal, confirmDialog } from './dom.js';

const TITLE = 'نسخة احتياطية — رجال الفجر';

/**
 * Tell the app shell that settings changed (app.js re-applies theme/branding): event `fajr:settings`.
 * @param {import('../types.js').Settings} settings
 * @returns {void}
 */
export function announceSettings(settings) {
  window.dispatchEvent(new CustomEvent('fajr:settings', { detail: settings }));
}

/**
 * Tell the app shell that students/attendance changed (app.js re-checks the backup reminder): `fajr:data`.
 * @returns {void}
 */
export function announceDataChange() {
  window.dispatchEvent(new CustomEvent('fajr:data'));
}

/**
 * Start building the backup file. Start it early (e.g. while a confirm dialog is open) so the share sheet
 * can open right after the user's tap, while it still counts as a user gesture.
 * @returns {Promise<{blob: Blob, filename: string}>}
 */
export function prepareBackup() {
  const p = exportBackup().then((obj) => ({
    blob: new Blob([JSON.stringify(obj)], { type: 'application/json' }),
    filename: backupFileName(),
  }));
  p.catch(() => {}); // a discarded preparation must not surface as an unhandled rejection
  return p;
}

async function stamp() {
  announceSettings(await saveSettings({ lastBackupAt: Date.now() }));
}

/**
 * Share or download a backup and stamp lastBackupAt unless the user cancelled the share sheet.
 * @param {Promise<{blob: Blob, filename: string}>} [prepared]
 * @returns {Promise<'shared'|'downloaded'|false>}
 * @throws when the export itself fails
 */
export async function backupNow(prepared = prepareBackup()) {
  const { blob, filename } = await prepared;
  const result = await shareOrDownload(blob, filename, TITLE);
  if (result) await stamp();
  return result;
}

/**
 * Safeguard before a destructive action (reset, replace-restore): shares/downloads the backup; after a plain
 * download the user confirms the file was really saved. When no backup could be confirmed, asks once
 * (danger) whether to continue without one.
 * @param {Promise<{blob: Blob, filename: string}>} prepared
 * @param {{action: string, label: string}} words e.g. {action: 'التصفير', label: 'تصفير'}
 * @returns {Promise<boolean>} true = go ahead
 */
export async function safeguardBackup(prepared, { action, label }) {
  let saved = false;
  try {
    const { blob, filename } = await prepared;
    const result = await shareOrDownload(blob, filename, TITLE);
    if (result === 'shared') saved = true;
    else if (result === 'downloaded') {
      saved = await modal({
        title: 'حفظ النسخة الاحتياطية',
        body: `هل تم حفظ ملف النسخة الاحتياطية (${filename})؟`,
        actions: [
          { label: 'لا', value: 'no', kind: 'ghost' },
          { label: 'نعم، تم الحفظ', value: 'yes', kind: 'primary' },
        ],
      }) === 'yes';
    }
  } catch (err) {
    console.error('safeguard backup failed', err);
    saved = false;
  }
  if (saved) {
    try { await stamp(); } catch (err) { console.error(err); } // the file exists; a missed stamp is harmless
    return true;
  }
  return confirmDialog({
    title: 'لم تُحفظ النسخة الاحتياطية',
    message: `تعذّر حفظ نسخة احتياطية. هل تريد ${action} بدون نسخة؟`,
    confirmLabel: `${label} بدون نسخة`,
    danger: true,
  });
}
