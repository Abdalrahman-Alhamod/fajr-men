// #/setup «تجهيز البرنامج»: a checklist for the first days. Each item is done from the data (core/setup.js) and
// links to the screen that does the job; the mosque name is typed right here. Then «ابدأ المسح», and «إخفاء قائمة
// التجهيز» (device-local `setupDismissed`: no more first-run landing). Under it, always, «أدوات التجهيز».
// A «ماسح» device sets nothing up (app.js redraws this route when the role changes).
// Does not import app.js (that would boot the app inside the browser tests).

import { h, icon, mount, toast } from '../ui/dom.js';
import { setPageTitle, onDataChange } from '../ui/shell.js';
import { announceSettings } from '../ui/backup-flow.js';
import { isStandalone } from '../ui/pwa.js';
import { isScanner, scannerOnlyCard } from '../ui/sync-gate.js';
import { getSettings, saveSettings, listStudents, getSyncState, listAttendance } from '../data/repo.js';
import { setupStatus, PHOTOS_OFF } from '../core/setup.js';
import { toArabicDigits, countLabel } from '../core/format.js';

const STUDENTS = { one: 'طالب واحد', two: 'طالبان', few: 'طلاب', many: 'طالباً' };
const num = (n) => toArabicDigits(n);

// «أدوات التجهيز»: the permanent addresses of the setup jobs (the same screens the other menus open).
const TOOLS = [
  ['#/students/import', 'sheet', 'استيراد من Excel'],
  ['#/students/photos', 'camera', 'إضافة الصور بسرعة'],
  ['#/settings?tab=general&focus=halaqat', 'users', 'الحلقات'],
  ['#/settings?tab=cards&focus=social', 'qr', 'روابط ظهر البطاقة'],
  ['#/cards', 'print', 'مقاس البطاقة وخياراتها'],
  ['#/settings?tab=posts', 'share', 'المنشورات وواتساب'],
  ['#/settings?tab=sync', 'sync', 'أجهزة المسجد'],
  ['#/install', 'download', 'تثبيت التطبيق'],
];

const link = (href, label, { primary = false, iconName = null } = {}) =>
  h('a', { href, class: ['btn btn-sm', primary && 'btn-primary'] }, iconName ? icon(iconName, 18) : null, label);

export async function render(root) {
  setPageTitle('تجهيز البرنامج');
  if (isScanner()) {
    root.append(h('section', { class: 'page setup-page' }, scannerOnlyCard({ href: '#/scan', label: 'العودة إلى المسح' })));
    return;
  }

  const page = h('section', { class: 'page setup-page', 'data-setup': '' });
  root.append(page);

  let settings = null;
  let busy = false;

  async function save(patch) {
    try {
      settings = await saveSettings(patch);
      announceSettings(settings);
      return true;
    } catch (err) {
      console.error(err);
      toast('تعذّر حفظ الإعداد', 'error');
      return false;
    }
  }

  // The name field is made once: a repaint keeps it (focus and caret), only the ticks around it change.
  const nameInput = h('input', {
    id: 'setup-name', class: 'input', type: 'text', dir: 'auto', autocomplete: 'off', maxlength: '60',
    placeholder: 'مثال: جامع النور', 'data-setup-name': '',
  });
  let nameTimer = 0;
  const flushName = async () => {
    clearTimeout(nameTimer);
    const v = nameInput.value.trim();
    if (v === (settings?.mosqueName || '')) return;
    if (await save({ mosqueName: v })) await paint();
  };
  nameInput.addEventListener('input', () => { clearTimeout(nameTimer); nameTimer = setTimeout(flushName, 500); });
  nameInput.addEventListener('change', flushName);

  const hero = h('div', { class: 'card card-hero setup-hero', 'aria-live': 'polite' });
  const list = h('ol', { class: 'card setup-list', role: 'list' }); // list-style none: keep the list semantics (Safari)
  const actions = h('div', { class: 'setup-actions' });
  const tools = h('nav', { class: 'setup-tools', 'data-setup-tools': '', 'aria-labelledby': 'setup-tools-title' },
    h('h2', { class: 'section-title', id: 'setup-tools-title' }, 'أدوات التجهيز'),
    h('ul', { class: 'list' }, TOOLS.map(([href, ic, label]) => h('li', null,
      h('a', { href, class: 'list-item setup-tool' },
        h('span', { class: 'setup-tool-icon', 'aria-hidden': 'true' }, icon(ic, 20)),
        h('span', { class: 'list-main list-title' }, label),
        h('span', { class: 'row-chevron', 'aria-hidden': 'true' }, icon('forward', 18)))))));
  mount(page, hero, list, actions, tools);

  async function run(fn) {
    if (busy) return;
    busy = true;
    try { await fn(); } finally { busy = false; }
  }

  let paintSeq = 0;
  async function paint() {
    const seq = ++paintSeq;
    const [s, students, sync, att] = await Promise.all([getSettings(), listStudents(), getSyncState(), listAttendance()]);
    if (seq !== paintSeq) return; // a newer paint started: never draw over it with older data
    settings = s;
    if (document.activeElement !== nameInput) nameInput.value = s.mosqueName || '';
    const st = setupStatus({ settings: s, students, syncOn: !!sync, standalone: isStandalone(), hasAttendance: att.length > 0 });

    const ready = st.done === st.total;
    mount(hero,
      h('div', { class: 'setup-hero-head' },
        h('h2', { class: 'card-title setup-hero-title' }, ready ? 'البرنامج جاهز' : 'الخطوات الأساسية'),
        h('span', { class: ['badge', ready ? 'badge-present' : 'badge-gold', 'setup-progress'], 'data-setup-progress': '' },
          `${num(st.done)} من ${num(st.total)}`)),
      h('div', {
        class: 'setup-bar', role: 'progressbar', 'aria-label': 'الخطوات الأساسية',
        'aria-valuemin': '0', 'aria-valuemax': String(st.total), 'aria-valuenow': String(st.done),
        'aria-valuetext': `${num(st.done)} من ${num(st.total)}`,
      }, h('span', { class: 'setup-bar-fill', style: `inline-size: ${(st.done / st.total) * 100}%` })),
      h('p', { class: 'muted setup-hero-text' }, ready
        ? 'اكتملت الخطوات الأساسية. ابدأ المسح عند صلاة الفجر.'
        : 'كل خطوة تُعلَّم وحدها عند إتمامها.'),
      // A new phone of a mosque that already uses the app joins it instead of setting up again: straight to the
      // join scanner (settings opens it on `join=scan`).
      st.students || st.sync ? null : h('div', { class: 'setup-join', 'data-setup-join': '' },
        h('span', { class: 'setup-join-text' }, 'المسجد يستخدم التطبيق على جوال آخر؟'),
        h('a', { href: '#/settings?tab=sync&join=scan', class: 'btn btn-sm' }, icon('scan', 18), 'انضم بمسح رمز الجوال الرئيسي')));

    n = 0;
    const items = [
      item('name', 'اسم المسجد وشعاره', st.name, false,
        st.name ? 'يظهر في لوحات الشرف والتقارير وبطاقات QR.' : 'اكتب اسم المسجد أو البرنامج، ويمكن إضافة شعاره.',
        [h('label', { class: 'sr-only', for: 'setup-name' }, 'اسم المسجد/البرنامج'), nameInput],
        [link('#/settings?tab=general', 'تغيير الشعار', { iconName: 'image' })]),
      item('students', 'الطلاب', st.students, false,
        st.students ? countLabel(students.length, STUDENTS) : 'أضف طلاب المسجد من ملف Excel أو واحداً واحداً.', null,
        [link('#/students/import', 'استيراد من Excel', { primary: !st.students, iconName: 'sheet' }),
          link('#/students/new', 'إضافة طالب', { iconName: 'plus' })]),
      // A required decision: add the photos, or «لن نستخدم الصور».
      item('photos', 'صور الطلاب', st.photos, false,
        st.declined ? `الصور مخفية في كل مكان${st.sync ? ' (على كل أجهزة المسجد)' : ''}، ولم تُحذف أي صورة.`
          : st.photos ? (st.missing ? `بعض الطلاب بلا صور (${num(st.missing)}).` : 'لكل الطلاب صور.')
            : 'أضف الصور، أو اختر ألّا تستخدمها.' + (st.missing ? ` بدون صورة: ${countLabel(st.missing, STUDENTS)}.` : ''), null,
        st.declined
          ? [link('#/settings?tab=cards', 'إظهار الصور')]
          : [
            st.missing ? link('#/students/photos', `إضافة الصور بسرعة (${num(st.missing)})`, { iconName: 'camera' }) : null,
            st.photos ? null : h('button', {
              type: 'button', class: 'btn btn-sm btn-ghost', 'data-act': 'setup-no-photos',
              onClick: () => run(async () => { if (await save({ photoDisplay: { ...PHOTOS_OFF } })) await paint(); }),
            }, 'لن نستخدم الصور'),
          ]),
      item('cards', 'طباعة البطاقات', st.cards, false,
        st.cards ? 'طُبعت البطاقات.' : 'اطبع بطاقات QR ووزّعها على الطلاب، ثم اضغط «تم».', null,
        [link('#/cards', 'طباعة البطاقات', { primary: st.students && !st.cards, iconName: 'print' }),
          st.cards ? null : h('button', {
            type: 'button', class: 'btn btn-sm', 'data-act': 'setup-cards-done',
            onClick: () => run(async () => { if (await save({ cardsPrintedAt: Date.now() })) await paint(); }),
          }, icon('check', 18), 'تم')]),
      item('sync', 'أجهزة أخرى', st.sync, true,
        st.sync ? 'المزامنة مفعّلة.' : 'ليمسح أكثر من جوال ويرى الجميع نفس الحضور.', null,
        [link('#/settings?tab=sync', 'مزامنة أجهزة المسجد', { iconName: 'sync' })]),
      item('install', 'تثبيت التطبيق', st.install, true,
        st.install ? 'التطبيق مثبت.' : 'يفتح من الشاشة الرئيسية ويعمل دون إنترنت.', null,
        st.install ? [] : [link('#/install', 'تثبيت التطبيق', { iconName: 'download' })]),
    ];
    mount(list, items);

    mount(actions,
      h('a', { href: '#/scan', class: 'btn btn-primary btn-block btn-lg', 'data-act': 'setup-start' }, icon('scan'), 'ابدأ المسح'),
      s.setupDismissed ? null : h('button', {
        type: 'button', class: 'btn btn-ghost btn-block', 'data-act': 'setup-dismiss',
        onClick: () => run(async () => {
          if (!await save({ setupDismissed: true })) return;
          toast('أُخفيت قائمة التجهيز — تجدها في الإعدادات', 'success');
          location.hash = '#/scan';
        }),
      }, 'إخفاء قائمة التجهيز'));
  }

  /** One checklist row: a tick (or its number), the title, «اختياري», a status line, then its field and buttons. */
  let n = 0;
  function item(id, title, done, optional, text, field, buttons) {
    const btns = (buttons || []).filter(Boolean);
    const index = ++n;
    return h('li', { class: ['setup-item', done && 'is-done'], 'data-setup-item': id, 'data-done': String(done) },
      h('span', { class: 'setup-check', 'aria-hidden': 'true' }, done ? icon('check', 18) : num(index)),
      h('div', { class: 'setup-body' },
        h('h3', { class: 'setup-title' }, title,
          optional ? h('span', { class: 'badge badge-muted setup-optional' }, 'اختياري') : null,
          h('span', { class: 'sr-only' }, done ? ' — تم' : ' — لم يتم بعد')),
        h('p', { class: 'setup-text' }, text),
        field ? h('div', { class: 'setup-field' }, field) : null,
        btns.length ? h('div', { class: 'setup-buttons' }, btns) : null));
  }

  await paint();
  // Students added or pulled from the other phones tick the list while it is open.
  onDataChange(() => paint(), { busy: () => busy, el: page });
}
