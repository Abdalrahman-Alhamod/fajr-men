// Who may take decisions that sync to every device. Until device roles exist, this device may.

let gate = null;

/**
 * True when this device may resolve a pair of students sharing a name («دمج» / «مختلفان»). Otherwise the UI
 * shows «بانتظار قرار الجهاز الرئيسي».
 * @returns {boolean}
 */
export function canResolveDuplicates() {
  return gate ? !!gate() : true;
}

/**
 * Replace the rule behind canResolveDuplicates (null restores the default).
 * @param {(() => boolean)|null} fn
 * @returns {void}
 */
export function setResolveGate(fn) {
  gate = typeof fn === 'function' ? fn : null;
}
