// Student avatar: photo (object URL, revoked as soon as the image has loaded or failed) or initial on a hued circle.
// Settings → الصور (settings.photoDisplay) can turn photos off per context: then avatar(…, context) returns null
// and the caller lays the row out without an avatar at all (no initials placeholder either).

import { h } from './dom.js';
import { initials, avatarHue, avatarColor } from '../core/format.js';
import { cleanPhotoDisplay } from '../core/backup.js';

let display = cleanPhotoDisplay(null);

/**
 * Apply settings.photoDisplay (app.js at boot; every `fajr:settings` event updates it too).
 * @param {unknown} photoDisplay
 * @returns {void}
 */
export function setPhotoDisplay(photoDisplay) { display = cleanPhotoDisplay(photoDisplay); }

/**
 * Whether student photos (and their avatars) are shown in a context.
 * @param {'scan'|'cards'|'boards'|'lists'} context
 * @returns {boolean}
 */
export function photosShown(context) { return display[context] !== false; }

if (typeof window !== 'undefined') {
  window.addEventListener('fajr:settings', (e) => { if (e.detail && 'photoDisplay' in e.detail) setPhotoDisplay(e.detail.photoDisplay); });
}

/**
 * Round avatar: the photo (object URL revoked once loaded) or the initial on a colour from the id. The
 * element is role="img" labelled with the name.
 * `context`: where it is shown; when photos are turned off there, returns null (no avatar element at all).
 * @param {Partial<import('../types.js').Student>|null} student
 * @param {number} [size] px
 * @param {'scan'|'cards'|'boards'|'lists'|null} [context] null: always shown (e.g. the student form)
 * @returns {HTMLSpanElement|null}
 */
export function avatar(student, size = 48, context = null) {
  if (context && !photosShown(context)) return null;
  const s = student || {};
  const hue = avatarHue(s.id ?? s.name ?? '');
  const el = h('span', {
    class: 'avatar',
    role: 'img',
    'aria-label': s.name || '',
    style: {
      width: size + 'px',
      height: size + 'px',
      fontSize: Math.round(size * 0.42) + 'px',
      background: avatarColor(hue).css,
    },
  });
  if (s.photo instanceof Blob) {
    const url = URL.createObjectURL(s.photo);
    const img = h('img', { src: url, alt: '', decoding: 'async', draggable: 'false' });
    // Once decoded the image keeps rendering without the URL, so release it right away.
    img.addEventListener('load', () => URL.revokeObjectURL(url), { once: true });
    // Fall back to the initial if the blob is not a decodable image.
    img.addEventListener('error', () => {
      URL.revokeObjectURL(url);
      img.remove();
      el.classList.remove('has-photo');
      el.textContent = initials(s.name);
    }, { once: true });
    el.append(img);
    el.classList.add('has-photo');
  } else {
    el.textContent = initials(s.name);
  }
  return el;
}
