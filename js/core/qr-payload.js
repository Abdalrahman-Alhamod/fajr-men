import { isStudentId } from './ids.js';

const PREFIX = 'FAJR1|';

/**
 * Text of a student's QR code: "FAJR1|<id>|<name>".
 * @param {{id: string, name: string}} student
 * @returns {string}
 */
export function encodeStudentQr({ id, name }) {
  return `${PREFIX}${id}|${name}`;
}

export const MAX_QR_NAME = 80;

/**
 * Clean a name read from a QR code (it may come from any printer/phone): whitespace and newlines collapse to
 * one space; C0 controls, DEL, zero-width and bidi controls (U+200B–U+202E, U+2066–U+2069) are removed; at most
 * MAX_QR_NAME characters are kept.
 * @param {string} raw
 * @returns {string}
 */
export function cleanQrName(raw) {
  const s = raw
    .replace(/\s+/g, ' ')
    .replace(/[\u0000-\u001f\u007f\u200b-\u202e\u2066-\u2069]/g, '')
    .replace(/ {2,}/g, ' ')
    .trim();
  return Array.from(s).slice(0, MAX_QR_NAME).join('').trim();
}

/**
 * Parse a scanned QR text; null unless it is an app code with a valid id and a non-empty name (after
 * cleaning: collapsed whitespace, no control/zero-width/bidi characters, at most 80 characters).
 * @param {unknown} text
 * @returns {{id: string, name: string}|null}
 */
export function parseStudentQr(text) {
  if (typeof text !== 'string') return null;
  const t = text.trim();
  if (!t.startsWith(PREFIX)) return null;
  const rest = t.slice(PREFIX.length);
  const i = rest.indexOf('|');
  if (i < 0) return null;
  const id = rest.slice(0, i);
  const name = cleanQrName(rest.slice(i + 1));
  if (!isStudentId(id) || !name) return null;
  return { id, name };
}

/**
 * True when a scanned/pasted text looks like a sync join or recovery code (cheap prefix check, no parsing).
 * @param {unknown} text
 * @returns {boolean}
 */
export function isSyncCodeText(text) {
  return typeof text === 'string' && text.trim().startsWith('FAJRSYNC1|');
}

/**
 * True when a scanned text is a parent-page link (the QR on the back of a card: `…/parent.html#<pid>.<pkey>`, see
 * core/parent.js). It is not a student card: the attendance camera records nothing for it.
 * @param {unknown} text
 * @returns {boolean}
 */
export function isParentQrText(text) {
  if (typeof text !== 'string') return false;
  const t = text.trim();
  const hash = t.indexOf('#');
  return hash > 0 && /(^|\/)parent\.html$/i.test(t.slice(0, hash).split('?')[0]);
}
