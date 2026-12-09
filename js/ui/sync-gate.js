// Who may take decisions that sync to every device: with sync off this device; with sync on, a main device.
// The role is pushed in by the sync status (ui/sync-status.js) and the sync tab, so the check stays synchronous.
// A change of role dispatches `fajr:role` on window ({detail: {role}}): views that hide edits from a scanner
// (isScanner) redraw on it.

let gate = null;
let role = /** @type {'main'|'member'|'scanner'|null} */ (null);

/**
 * True when this device may resolve a pair of students sharing a name («دمج» / «مختلفان»): sync is off or this
 * device is a main. Otherwise the UI shows «بانتظار قرار الجهاز الرئيسي».
 * @returns {boolean}
 */
export function canResolveDuplicates() {
  if (gate) return !!gate();
  return role === null || role === 'main';
}

/**
 * This device's sync role, or null when sync is off.
 * @param {'main'|'member'|'scanner'|null|undefined} r
 * @returns {void}
 */
export function setSyncRole(r) {
  const next = r === 'main' || r === 'member' || r === 'scanner' ? r : null;
  if (next === role) return;
  role = next;
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('fajr:role', { detail: { role } }));
}

/**
 * This device's sync role as last pushed in (null: sync off, or not known yet).
 * @returns {'main'|'member'|'scanner'|null}
 */
export function syncRole() {
  return role;
}

/**
 * True when this device is a scanner of a sync group: it records attendance only (no student, photo or synced
 * setting edits, no restore).
 * @returns {boolean}
 */
export function isScanner() {
  return role === 'scanner';
}

/**
 * Replace the rule behind canResolveDuplicates (null restores the default; tests).
 * @param {(() => boolean)|null} fn
 * @returns {void}
 */
export function setResolveGate(fn) {
  gate = typeof fn === 'function' ? fn : null;
}
