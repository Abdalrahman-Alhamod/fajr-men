export const ID_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const ID_RE = new RegExp(`^[${ID_ALPHABET}]{6}$`);

/**
 * New random student id: 6 characters from ID_ALPHABET (no 0/O/1/I), not in `existing`.
 * @param {Set<string>} existing ids already used
 * @param {() => number} [rand] random source in [0, 1) (injectable for tests)
 * @returns {string}
 */
export function newStudentId(existing, rand = Math.random) {
  for (;;) {
    let id = '';
    for (let i = 0; i < 6; i++) id += ID_ALPHABET[Math.floor(rand() * ID_ALPHABET.length)];
    if (!existing.has(id)) return id;
  }
}

/**
 * True for a well-formed student id.
 * @param {unknown} s
 * @returns {boolean}
 */
export function isStudentId(s) {
  return typeof s === 'string' && ID_RE.test(s);
}
