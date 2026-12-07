// Who may take decisions that sync to every device: with sync off this device; with sync on, a main device.
// The role is pushed in by the sync status (ui/sync-status.js) and the sync tab, so the check stays synchronous.

let gate = null;
let role = /** @type {'main'|'member'|null} */ (null);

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
 * @param {'main'|'member'|null|undefined} r
 * @returns {void}
 */
export function setSyncRole(r) {
  role = r === 'main' || r === 'member' ? r : null;
}

/**
 * This device's sync role as last pushed in (null: sync off, or not known yet).
 * @returns {'main'|'member'|null}
 */
export function syncRole() {
  return role;
}

/**
 * Replace the rule behind canResolveDuplicates (null restores the default; tests).
 * @param {(() => boolean)|null} fn
 * @returns {void}
 */
export function setResolveGate(fn) {
  gate = typeof fn === 'function' ? fn : null;
}
