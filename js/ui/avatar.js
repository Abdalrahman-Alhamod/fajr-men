// Student avatar: photo (object URL, revoked as soon as the image has loaded or failed) or initial on a hued circle.

import { h } from './dom.js';
import { initials, avatarHue, avatarColor } from '../core/format.js';

/**
 * Round avatar: the photo (object URL revoked once loaded) or the initial on a colour from the id. The
 * element is role="img" labelled with the name.
 * @param {Partial<import('../types.js').Student>|null} student
 * @param {number} [size] px
 * @returns {HTMLSpanElement}
 */
export function avatar(student, size = 48) {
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
