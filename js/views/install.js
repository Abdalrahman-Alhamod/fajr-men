// #/install — how to install the app on Android (Chrome), iPhone (Safari) and laptops, with the browser's
// install button when it is offered (beforeinstallprompt) and an "التطبيق مثبت" state when already installed.

import { h, icon, mount, toast } from '../ui/dom.js';
import { setPageTitle, onCleanup } from '../ui/shell.js';
import { isStandalone, canPromptInstall, promptInstall, onInstallStateChange } from '../ui/pwa.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

function svg(attrs, ...children) {
  const el = document.createElementNS(SVG_NS, attrs.tag || 'svg');
  for (const [k, v] of Object.entries(attrs)) if (k !== 'tag') el.setAttribute(k, v);
  el.append(...children);
  return el;
}
const s = (tag, attrs) => svg({ tag, ...attrs });

/** Simple phone drawing that highlights where the button is: 'android' (menu at the top) or 'ios' (share at the bottom). */
function phoneArt(platform) {
  const ios = platform === 'ios';
  const hot = ios ? { cx: 60, cy: 186 } : { cx: 32, cy: 34 };
  return svg({ viewBox: '0 0 120 220', width: 96, height: 176, class: 'install-art', 'aria-hidden': 'true', focusable: 'false' },
    s('rect', { x: 6, y: 4, width: 108, height: 212, rx: 18, class: 'ia-body' }),
    s('rect', { x: 14, y: 22, width: 92, height: 176, rx: 6, class: 'ia-screen' }),
    // address bar (top on Android, bottom on iPhone Safari)
    s('rect', { x: 20, y: ios ? 168 : 27, width: 80, height: 14, rx: 7, class: 'ia-bar' }),
    // page content
    s('rect', { x: 24, y: ios ? 40 : 56, width: 72, height: 8, rx: 4, class: 'ia-line' }),
    s('rect', { x: 24, y: ios ? 56 : 72, width: 52, height: 8, rx: 4, class: 'ia-line' }),
    s('circle', { cx: 60, cy: ios ? 112 : 124, r: 20, class: 'ia-sun' }),
    ios
      ? s('path', { d: 'M60 179v9M56 183l4-4 4 4M54 186v5h12v-5', class: 'ia-glyph' })
      : s('path', { d: 'M32 30.5v.01M32 34v.01M32 37.5v.01', class: 'ia-glyph ia-dots' }),
    s('circle', { ...hot, r: 13, class: 'ia-hot' }));
}

function steps(items) {
  return h('ol', { class: 'install-steps' }, items.map(([ic, text], i) =>
    h('li', { class: 'install-step' },
      h('span', { class: 'install-step-num', 'aria-hidden': 'true' }, String(i + 1).replace(/\d/g, (d) => '٠١٢٣٤٥٦٧٨٩'[d])),
      h('span', { class: ['install-step-icon', !ic && 'is-empty'], 'aria-hidden': 'true' }, ic ? icon(ic, 20) : null),
      h('span', { class: 'install-step-text' }, text))));
}

function platformCard(title, sub, art, list) {
  return h('div', { class: 'card install-card' },
    h('div', { class: 'install-card-head' },
      h('div', null, h('h2', { class: 'card-title' }, title), h('p', { class: 'muted' }, sub)),
      art),
    list);
}

export async function render(root) {
  setPageTitle('تثبيت التطبيق');
  const status = h('div', { class: 'install-status' });
  const page = h('section', { class: 'page install-page' },
    h('div', { class: 'card card-hero install-hero' },
      h('img', { src: 'icons/icon-192.png', alt: '', width: 72, height: 72, class: 'install-hero-icon' }),
      h('div', { class: 'install-hero-text' },
        h('h2', { class: 'card-title' }, 'ثبّت «رجال الفجر» على هاتفك'),
        h('p', { class: 'muted' }, 'بعد التثبيت يفتح التطبيق من الشاشة الرئيسية كأي تطبيق، ويعمل دون إنترنت، ويحافظ المتصفح على بياناته.'),
        status)),
    platformCard('أندرويد — متصفح Chrome', 'الطريقة على أغلب هواتف أندرويد', phoneArt('android'), steps([
      [null, 'افتح رابط التطبيق في متصفح Chrome.'],
      ['more', 'اضغط زر القائمة (⋮) بجانب شريط العنوان أعلى الشاشة.'],
      ['add-square', 'اختر «إضافة إلى الشاشة الرئيسية» أو «تثبيت التطبيق».'],
      ['check', 'اضغط «تثبيت»، وسيظهر رمز التطبيق على الشاشة الرئيسية.'],
    ])),
    platformCard('آيفون — متصفح Safari', 'يجب استخدام Safari نفسه، لا متصفحاً آخر', phoneArt('ios'), steps([
      [null, 'افتح رابط التطبيق في متصفح Safari.'],
      ['share', 'اضغط زر المشاركة (مربع يخرج منه سهم) أسفل الشاشة.'],
      ['add-square', 'مرّر القائمة واختر «إضافة إلى الشاشة الرئيسية».'],
      ['check', 'اضغط «إضافة» أعلى الشاشة، ثم افتح التطبيق من رمزه.'],
    ])),
    h('div', { class: 'card' },
      h('h2', { class: 'card-title' }, 'اللابتوب (Chrome أو Edge)'),
      h('p', { class: 'muted settings-text' }, 'اضغط رمز التثبيت في طرف شريط العنوان، أو من القائمة اختر «تثبيت رجال الفجر».'),
      h('div', { class: 'notice' }, icon('offline', 20),
        h('span', null, 'افتح التطبيق مرة واحدة وأنت متصل بالإنترنت ليُحفظ كاملاً على الجهاز، وبعدها يعمل دون اتصال. وتذكّر أخذ نسخة احتياطية بين حين وآخر من الإعدادات.'))));

  function paint() {
    if (isStandalone()) {
      mount(status, h('span', { class: 'badge badge-present install-badge' }, icon('check', 16), 'التطبيق مثبت'));
    } else if (canPromptInstall()) {
      mount(status, h('button', {
        type: 'button', class: 'btn btn-primary', async onClick(e) {
          e.currentTarget.disabled = true;
          const outcome = await promptInstall();
          if (outcome === 'accepted') toast('تم تثبيت التطبيق', 'success');
          paint();
        },
      }, icon('download'), 'تثبيت الآن'));
    } else {
      mount(status);
    }
  }
  paint();
  onCleanup(onInstallStateChange(paint));
  root.append(page);
}
