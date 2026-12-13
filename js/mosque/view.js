// «صفحة المسجد»: the view shared by the standalone page (mosque/) and the parent portal (a parent who scans a card
// back sees the same page inside the portal). The mosque name and the app logo, then every link as a large button
// that opens it directly; without links, the mosque only and one line about «رجال الفجر». No QR codes here.
// When the address carries the mosque secret (a group with sync), the mosque logo is fetched in the background
// (core/mosque-logo.js) and takes the app icon's place on a white plate; until then, and on any failure, the app icon
// stays, quietly.
// Light on purpose: the pure decoder (core/mosque-page.js), the logo reader (core/mosque-logo.js) and nothing of the app.

import { fetchMosqueLogo } from '../core/mosque-logo.js';

/** Texts of the mosque page. */
export const MOSQUE_TEXT = Object.freeze({
  app: 'رجال الفجر',
  page: 'صفحة المسجد',
  noName: 'مسجد',
  links: 'روابط المسجد',
  contact: 'تواصل مع المسجد',
  noLinks: 'لم يضف المسجد روابط بعد',
  about: 'يسجّل المسجد حضور طلابه لصلاة الفجر ببطاقات «رجال الفجر».',
  aboutTitle: 'حضور الفجر في هذا المسجد',
  features: Object.freeze([
    ['card', 'لكل طالب بطاقة تُمسح عند باب المسجد كل فجر'],
    ['trophy', 'لوحة شرف كل شهر للمواظبين على صلاة الفجر'],
    ['family', 'وليّ الأمر يتابع حضور ابنه من «بوابة الأهل»'],
  ]),
  portal: 'افتح بوابة الأهل',
  portalTitle: 'تابع حضور ابنك: بوابة الأهل',
  portalHint: 'افتح البوابة وامسح بطاقة ابنك (الوجه الأمامي) مرة واحدة',
  bad: 'هذا الرابط لا يحمل صفحة مسجد — امسح الرمز على ظهر البطاقة مرة أخرى، أو اطلب الرابط من المسجد.',
  opens: 'يفتح في نافذة جديدة',
  hints: Object.freeze({
    whatsapp: 'انضم إلى مجموعة المسجد',
    telegram: 'تابع قناة المسجد',
    facebook: 'صفحة المسجد على فيسبوك',
    phone: 'راسل المسجد على واتساب',
  }),
});

// 24×24 icons in the app's line style; the platform marks are simple filled shapes inside a coloured tile.
const ICONS = {
  whatsapp: '<path d="M4.2 19.8l1.1-3.6A8 8 0 1 1 8.2 19L4.2 19.8z" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"/><path d="M9 10.2c.3 1.9 2.4 4 4.4 4.4l1-1.1 1.8.8c-.2 1-1.1 1.7-2.1 1.6-2.9-.3-5.5-2.9-5.8-5.8-.1-1 .6-1.9 1.6-2.1l.8 1.8-1 .9z" fill="currentColor"/>',
  telegram: '<path d="M20.5 4.5 3.6 11.1c-.8.3-.8 1.4 0 1.7l4.1 1.4 1.6 5c.2.7 1.1.9 1.6.4l2.3-2.2 4.2 3.1c.6.4 1.4.1 1.6-.6l2.8-13.3c.2-.8-.6-1.4-1.3-1.1z" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"/><path d="m7.8 14.2 9.2-6.4-6.6 7.6" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"/>',
  facebook: '<path d="M13.6 21v-7.6h2.6l.4-3.1h-3V8.4c0-.9.3-1.5 1.6-1.5h1.6V4.1c-.3 0-1.2-.1-2.3-.1-2.3 0-3.9 1.4-3.9 4v2.3H8v3.1h2.6V21z" fill="currentColor"/>',
  phone: '<path d="M5 4h3l1.5 4-2 1.5a11 11 0 0 0 5 5l1.5-2 4 1.5v3a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"/>',
  card: '<rect x="3" y="5" width="18" height="14" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.9"/><path d="M7 9h4v4H7zM14 10h4M14 13.5h3" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/>',
  trophy: '<path d="M8 4h8v4a4 4 0 0 1-8 0zM8 6H5a3 3 0 0 0 3 3.5M16 6h3a3 3 0 0 1-3 3.5M12 12v4M8.5 20h7M10 16h4l.5 4h-5z" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>',
  family: '<circle cx="9" cy="7.5" r="3" fill="none" stroke="currentColor" stroke-width="1.9"/><circle cx="17" cy="10" r="2.2" fill="none" stroke="currentColor" stroke-width="1.9"/><path d="M3.5 19a5.5 5.5 0 0 1 11 0M14 19a3.5 3.5 0 0 1 6.5-1.8" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/>',
  chevron: '<path d="m14 6-6 6 6 6" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>',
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

// The dawn scene behind the mosque name: a crescent, a few stars and a mosque on the horizon (decorative).
const SCENE = '<svg class="mq-scene" viewBox="0 0 360 140" preserveAspectRatio="xMidYMax meet" aria-hidden="true" focusable="false">'

  + '<g class="mq-stars"><circle cx="40" cy="26" r="1.6"/><circle cx="92" cy="14" r="1.2"/><circle cx="150" cy="34" r="1.4"/>'
  + '<circle cx="232" cy="18" r="1.2"/><circle cx="330" cy="70" r="1.3"/><circle cx="18" cy="64" r="1.1"/></g>'
  + '<g class="mq-mosque"><rect x="118" y="78" width="124" height="34" rx="2"/><path d="M146 80a34 30 0 0 1 68 0z"/>'
  + '<rect x="176" y="40" width="8" height="18" rx="1"/><path d="M180 30l3 8h-6z"/>'
  + '<rect x="96" y="50" width="10" height="62" rx="2"/><path d="M101 38l5 12H96z"/>'
  + '<rect x="254" y="50" width="10" height="62" rx="2"/><path d="M259 38l5 12h-10z"/>'
  + '<path class="mq-door" d="M172 112v-14a8 8 0 0 1 16 0v14z"/></g></svg>';

/**
 * The mosque page content: a dawn header (the app logo, or the mosque logo once it has loaded, the mosque name as
 * `h1`, «صفحة المسجد · رجال الفجر»), the mosque's links as large described buttons (or a short note when it has none),
 * then what the app does at this mosque with, on the standalone page, a button to the parent portal.
 * @param {{name: string, entries: {key: string, label: string, url: string, caption: string}[], secret?: string,
 *   server?: string}} data core/mosque-page decodeMosquePage(…)
 * @param {{icon: string, heading?: 'h1'|'h2', portal?: string, fetch?: typeof fetch, timeout?: number}} opts the app
 *   icon URL; `portal`: the portal's URL (omitted inside the portal itself); `fetch` / `timeout`: for the mosque logo
 * @returns {HTMLElement[]}
 */
export function mosqueView(data, { icon, heading = 'h1', portal, fetch, timeout }) {
  const name = data.name || MOSQUE_TEXT.noName;
  const sub = heading === 'h1' ? 'h2' : 'h3';
  const head = el('header', { class: ['card', 'mq-head', 'mq-hero'] });
  head.insertAdjacentHTML('afterbegin', SCENE);
  const appIcon = el('img', { class: 'mq-logo', src: icon, alt: '', width: 64, height: 64 });
  if (data.secret) {
    head.dataset.logo = 'loading';
    showMosqueLogo(appIcon, data, { fetch, timeout }).then((shown) => { head.dataset.logo = shown ? 'mosque' : 'app'; });
  }
  head.append(
    appIcon,
    el(heading, { class: 'mq-name', tabindex: '-1' }, name),
    el('p', { class: 'mq-sub' }, `${MOSQUE_TEXT.page} · `, el('span', { class: 'brand-name' }, MOSQUE_TEXT.app)));

  const out = [head];
  // Parents reach «بوابة الأهل» from here (the card back has no portal line since 1.10.3): first, under the name.
  if (portal) {
    out.push(el('a', { class: ['card', 'mq-portal-card'], href: portal, 'data-mosque-portal': '' },
      el('span', { class: 'mq-feature-icon' }, svg('family', 26)),
      el('span', { class: 'mq-link-text' },
        el('span', { class: 'mq-link-label' }, MOSQUE_TEXT.portalTitle),
        el('span', { class: 'mq-link-hint' }, MOSQUE_TEXT.portalHint)),
      el('span', { class: 'mq-link-go' }, svg('chevron', 22))));
  }
  if (data.entries.length) {
    out.push(el('section', { class: 'mq-section', 'aria-label': MOSQUE_TEXT.links },
      el(sub, { class: 'mq-section-title' }, MOSQUE_TEXT.contact),
      el('ul', { class: 'mq-links', 'aria-label': MOSQUE_TEXT.links },
        data.entries.map((e) => el('li', null,
          el('a', { class: ['mq-link', `mq-${e.key}`], href: e.url, target: '_blank', rel: 'noopener noreferrer', 'data-link': e.key,
            'aria-label': `${e.label}: ${MOSQUE_TEXT.hints[e.key] || ''}، ${MOSQUE_TEXT.opens}` },
          el('span', { class: 'mq-link-icon' }, svg(e.key, 28)),
          el('span', { class: 'mq-link-text' },
            el('span', { class: 'mq-link-label' }, e.label),
            el('span', { class: 'mq-link-hint' }, MOSQUE_TEXT.hints[e.key] || ''),
            el('span', { class: 'mq-link-caption', dir: 'ltr' }, e.caption)),
          el('span', { class: 'mq-link-go' }, svg('chevron', 22))))))));
  } else {
    out.push(el('p', { class: ['card', 'mq-about', 'mq-none'], 'data-mosque-empty': '' },
      el('strong', null, MOSQUE_TEXT.noLinks), el('br'), MOSQUE_TEXT.about));
  }

  const info = el('section', { class: ['card', 'mq-info'] },
    el(sub, { class: 'mq-section-title' }, MOSQUE_TEXT.aboutTitle),
    el('ul', { class: 'mq-features' }, MOSQUE_TEXT.features.map(([ic, text]) =>
      el('li', null, el('span', { class: 'mq-feature-icon' }, svg(ic, 22)), el('span', null, text)))));
  out.push(info);
  return out;
}

/**
 * Put the mosque logo in place of the app icon `img` once it has been fetched and decoded; any failure keeps the icon.
 * @param {HTMLImageElement} img @param {{name: string, secret?: string, server?: string}} data
 * @param {{fetch?: typeof fetch, timeout?: number}} opts
 * @returns {Promise<boolean>} whether the mosque logo is shown
 */
async function showMosqueLogo(img, data, opts) {
  const url = await fetchMosqueLogo(data, opts);
  if (!url) return false;
  const logo = el('img', { class: 'mq-logo-img', src: url, alt: data.name ? `شعار ${data.name}` : 'شعار المسجد' });
  try { await logo.decode(); } catch (_) { return false; } // not an image a browser can draw
  if (!img.parentNode) return false;
  img.replaceWith(el('span', { class: 'mq-logo-plate', 'data-mosque-logo': '' }, logo));
  return true;
}

/** The friendly message of a link that carries no mosque page. @param {'h1'|'h2'} [heading] */
export function badLinkView(icon, heading = 'h1') {
  const head = el('section', { class: ['card', 'mq-head', 'mq-hero', 'mq-bad'], 'data-mosque-bad': '' });
  head.insertAdjacentHTML('afterbegin', SCENE);
  head.append(
    el('img', { class: 'mq-logo', src: icon, alt: '', width: 64, height: 64 }),
    el(heading, { class: 'mq-name', tabindex: '-1' }, MOSQUE_TEXT.page),
    el('p', { class: 'mq-sub' }, MOSQUE_TEXT.bad));
  return [head];
}
