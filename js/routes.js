// Hash route table and matcher (pure; no DOM).

// `nav` = which nav item is highlighted; `back` = parent route shown as a back button in the top bar; `edit` = a
// screen only for editing (a scanner device sees the scanner notice there, and it redraws when the role changes).
export const ROUTES = [
  { path: '/scan', view: 'scan', title: 'المسح', nav: 'scan' },
  { path: '/students', view: 'students', title: 'الطلاب', nav: 'students' },
  { path: '/students/photos', view: 'quick-photos', title: 'إضافة الصور بسرعة', nav: 'students', back: '#/students', edit: true },
  { path: '/students/new', view: 'student-form', title: 'طالب جديد', nav: 'students', back: '#/students', edit: true },
  { path: '/students/import', view: 'student-import', title: 'استيراد الطلاب', nav: 'students', back: '#/students', edit: true },
  { path: '/student/:id', view: 'student-detail', title: 'الطالب', nav: 'students', back: '#/students' },
  { path: '/student/:id/edit', view: 'student-form', title: 'تعديل الطالب', nav: 'students', back: (p) => `#/student/${encodeURIComponent(p.id)}`, edit: true },
  { path: '/today', view: 'today', title: 'تقرير اليوم', nav: 'today' },
  { path: '/honor', view: 'honor', title: 'لوحة الشرف', nav: 'honor' },
  { path: '/reports', view: 'reports', title: 'التقارير', nav: 'reports' },
  { path: '/cards', view: 'cards', title: 'بطاقات QR', nav: 'cards' },
  { path: '/settings', view: 'settings', title: 'الإعدادات', nav: 'settings' },
  { path: '/setup', view: 'setup', title: 'تجهيز البرنامج', nav: 'settings', back: '#/settings', edit: true },
  { path: '/install', view: 'install', title: 'تثبيت التطبيق', nav: 'settings', back: '#/settings?tab=data' },
];
export const DEFAULT_HASH = '#/scan';

/** Parse a location hash into { route, params } (query string after `?` is merged into params). */
export function matchRoute(hash) {
  const raw = String(hash || '').replace(/^#/, '');
  const qi = raw.indexOf('?');
  const path = (qi === -1 ? raw : raw.slice(0, qi)).replace(/\/+$/, '') || '/';
  const params = {};
  if (qi !== -1) {
    for (const [k, v] of new URLSearchParams(raw.slice(qi + 1))) params[k] = v;
  }
  const parts = path.split('/').filter(Boolean);
  for (const route of ROUTES) {
    const rp = route.path.split('/').filter(Boolean);
    if (rp.length !== parts.length) continue;
    const found = {};
    let ok = true;
    for (let i = 0; i < rp.length; i++) {
      if (rp[i].startsWith(':')) {
        try { found[rp[i].slice(1)] = decodeURIComponent(parts[i]); } catch { ok = false; break; }
      } else if (rp[i] !== parts[i]) { ok = false; break; }
    }
    if (ok) return { route, params: { ...params, ...found } };
  }
  return null;
}
