// «صفحة المسجد»: the view shared by the standalone page (mosque/) and the parent portal (a parent who scans a card
// back sees the same page inside the portal). The mosque name and the app logo, then every link as a large button
// that opens it directly; without links, the mosque only and one line about «رجال الفجر». No QR codes here.
// Light on purpose: the pure decoder (core/mosque-page.js) and nothing of the app.

/** Texts of the mosque page. */
export const MOSQUE_TEXT = Object.freeze({
  app: 'رجال الفجر',
  page: 'صفحة المسجد',
  noName: 'مسجد',
  links: 'روابط المسجد',
  about: 'يسجّل المسجد حضور طلابه لصلاة الفجر ببطاقات «رجال الفجر».',
  bad: 'هذا الرابط لا يحمل صفحة مسجد — امسح الرمز على ظهر البطاقة مرة أخرى، أو اطلب الرابط من المسجد.',
  opens: 'يفتح في نافذة جديدة',
});

// 24×24 icons in the app's line style; the platform marks are simple filled shapes inside a coloured tile.
const ICONS = {
  whatsapp: '<path d="M4.2 19.8l1.1-3.6A8 8 0 1 1 8.2 19L4.2 19.8z" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"/><path d="M9 10.2c.3 1.9 2.4 4 4.4 4.4l1-1.1 1.8.8c-.2 1-1.1 1.7-2.1 1.6-2.9-.3-5.5-2.9-5.8-5.8-.1-1 .6-1.9 1.6-2.1l.8 1.8-1 .9z" fill="currentColor"/>',
  telegram: '<path d="M20.5 4.5 3.6 11.1c-.8.3-.8 1.4 0 1.7l4.1 1.4 1.6 5c.2.7 1.1.9 1.6.4l2.3-2.2 4.2 3.1c.6.4 1.4.1 1.6-.6l2.8-13.3c.2-.8-.6-1.4-1.3-1.1z" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"/><path d="m7.8 14.2 9.2-6.4-6.6 7.6" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"/>',
  facebook: '<path d="M13.6 21v-7.6h2.6l.4-3.1h-3V8.4c0-.9.3-1.5 1.6-1.5h1.6V4.1c-.3 0-1.2-.1-2.3-.1-2.3 0-3.9 1.4-3.9 4v2.3H8v3.1h2.6V21z" fill="currentColor"/>',
  phone: '<path d="M5 4h3l1.5 4-2 1.5a11 11 0 0 0 5 5l1.5-2 4 1.5v3a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"/>',
  open: '<path d="M10 5H6a1 1 0 0 0-1 1v12a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-4M14 4h6v6M20 4l-9 9" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>',
};

/** Tiny element builder: el('p', {class: 'x'}, 'text', child…). */
function el(tag, attrs, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') e.className = Array.isArray(v) ? v.filter(Boolean).join(' ') : v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2).toLowerCase(), v);
    else e.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of kids.flat()) if (c !== null && c !== undefined && c !== false) e.append(c);
  return e;
}

function svg(name, size = 24) {
  const NS = 'http://www.w3.org/2000/svg';
  const s = document.createElementNS(NS, 'svg');
  for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', width: size, height: size, 'aria-hidden': 'true', focusable: 'false' })) s.setAttribute(k, String(v));
  s.innerHTML = ICONS[name] || '';
  return s;
}

/**
 * The mosque page content: a header (app logo, the mosque name as `h1`, «صفحة المسجد — رجال الفجر») and the links.
 * @param {{name: string, entries: {key: string, label: string, url: string, caption: string}[]}} data
 *   core/mosque-page decodeMosquePage(…)
 * @param {{icon: string, heading?: 'h1'|'h2'}} opts the app icon URL
 * @returns {HTMLElement[]}
 */
export function mosqueView(data, { icon, heading = 'h1' }) {
  const name = data.name || MOSQUE_TEXT.noName;
  const head = el('header', { class: ['card', 'card-hero', 'mq-head'] },
    el('img', { class: 'mq-logo', src: icon, alt: '', width: 64, height: 64 }),
    el(heading, { class: 'mq-name', tabindex: '-1' }, name),
    el('p', { class: 'mq-sub' }, `${MOSQUE_TEXT.page} — `, el('span', { class: 'brand-name' }, MOSQUE_TEXT.app)));
  if (!data.entries.length) {
    return [head, el('p', { class: ['card', 'mq-about'], 'data-mosque-empty': '' }, MOSQUE_TEXT.about)];
  }
  const list = el('ul', { class: 'mq-links', 'aria-label': MOSQUE_TEXT.links },
    data.entries.map((e) => el('li', null,
      el('a', { class: ['mq-link', `mq-${e.key}`], href: e.url, target: '_blank', rel: 'noopener noreferrer', 'data-link': e.key,
        'aria-label': `${e.label}، ${MOSQUE_TEXT.opens}` },
      el('span', { class: 'mq-link-icon' }, svg(e.key, 26)),
      el('span', { class: 'mq-link-text' },
        el('span', { class: 'mq-link-label' }, e.label),
        el('span', { class: 'mq-link-caption', dir: 'ltr' }, e.caption)),
      el('span', { class: 'mq-link-go' }, svg('open', 20))))));
  return [head, list];
}

/** The friendly message of a link that carries no mosque page. @param {'h1'|'h2'} [heading] */
export function badLinkView(icon, heading = 'h1') {
  return [el('section', { class: ['card', 'card-hero', 'mq-head', 'mq-bad'], 'data-mosque-bad': '' },
    el('img', { class: 'mq-logo', src: icon, alt: '', width: 64, height: 64 }),
    el(heading, { class: 'mq-name', tabindex: '-1' }, MOSQUE_TEXT.page),
    el('p', { class: 'mq-sub' }, MOSQUE_TEXT.bad))];
}
