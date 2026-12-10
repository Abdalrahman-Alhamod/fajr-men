// «صفحة المسجد» (mosque/): the page the QR on the card back opens. Everything it shows comes from the URL fragment
// (core/mosque-page.js), which never reaches a server; nothing is stored. A missing or broken fragment shows a
// friendly message. Light on purpose: no app shell, no storage, no service worker.

import { decodeMosquePage } from '../core/mosque-page.js';
import { mosqueView, badLinkView, MOSQUE_TEXT } from './view.js';

const ICON = new URL('../../icons/icon.svg', import.meta.url).href;

/**
 * Draw the page of `hash` into `root`.
 * @param {HTMLElement} root @param {string} hash
 * @returns {ReturnType<typeof decodeMosquePage>}
 */
export function renderMosquePage(root, hash) {
  const data = decodeMosquePage(hash);
  const main = document.createElement('main');
  main.id = 'main';
  main.className = 'mq-main';
  main.append(...(data ? mosqueView(data, { icon: ICON, portal: new URL('../../parent/', import.meta.url).href }) : badLinkView(ICON)));
  const foot = document.createElement('p');
  foot.className = 'mq-foot';
  const about = document.createElement('a');
  about.href = new URL('../../about/', import.meta.url).href;
  about.textContent = `عن ${MOSQUE_TEXT.app}`;
  foot.append(about);
  root.replaceChildren(main, foot);
  root.dataset.state = !data ? 'bad' : data.entries.length ? 'links' : 'info';
  document.title = data ? `${data.name || MOSQUE_TEXT.noName} — ${MOSQUE_TEXT.page}` : `${MOSQUE_TEXT.page} — ${MOSQUE_TEXT.app}`;
  return data;
}

if (typeof document !== 'undefined' && document.documentElement.dataset.page === 'mosque') {
  const mq = globalThis.matchMedia?.('(prefers-color-scheme: dark)');
  const theme = () => document.documentElement.setAttribute('data-theme', mq?.matches ? 'dark' : 'light');
  theme();
  mq?.addEventListener?.('change', theme);
  const root = /** @type {HTMLElement} */ (document.getElementById('app'));
  const draw = () => renderMosquePage(root, location.hash);
  draw();
  addEventListener('hashchange', draw);
}
