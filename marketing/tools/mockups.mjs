// Phone mockups for posts: each screenshot from shots.mjs in a phone frame (a laptop for the desktop board) on the
// brand's night sky, with a short Arabic headline (LAUNCH-GUIDE §2.2) and the brand line.
//
//   node marketing/tools/mockups.mjs [--only scan,honor-top] [--cdp-port 9790]
//
// Input: marketing/assets/screens/*.png (run shots.mjs first). Output: marketing/assets/mockups/{name}.png
// (1080×1350, feed) and {name}-story.png (1080×1920). A mockup whose screenshot is missing is skipped. Templates:
// marketing/tools/templates/mockup.html + base.css (rendered from file://, no server needed).
import { mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { options, MKT } from './lib/browser.mjs';
import { renderer, pixel } from './lib/render.mjs';

const opt = options();
const SCREENS = join(MKT, 'assets', 'screens');
const OUT = join(MKT, 'assets', 'mockups');
mkdirSync(OUT, { recursive: true });

// name → screenshot, headline (3–5 words), optional gold sub-line. Edit freely; the guide's six headlines first.
export const MOCKUPS = [
  { name: 'scan', shot: 'scan-dark', title: 'امسح… وانتهى', sub: 'لا لمس للشاشة بين طالب وآخر' },
  { name: 'today', shot: 'today-light', title: 'تقرير اليوم جاهز لواتساب' },
  { name: 'share', shot: 'share-light', title: 'تقرير اليوم جاهز لواتساب', sub: 'صور واضحة لكل المجموعة' },
  { name: 'honor-top', shot: 'honor-top-dark', title: 'لوحة شرف تُعلَّق في المسجد' },
  { name: 'honor-participants', shot: 'honor-participants-light', title: 'لوحة شرف تُعلَّق في المسجد', sub: 'المشاركون في صلاة الفجر' },
  { name: 'student', shot: 'student-light', title: 'روزنامة لكل طالب', sub: 'بالهجري والميلادي' },
  { name: 'cards', shot: 'cards-light', title: 'بطاقات تُطبع على A4' },
  { name: 'parent', shot: 'parent-light', title: 'ولي الأمر يتابع بنفسه' },
  { name: 'portal', shot: 'portal-light', title: 'بوابة الأهل', sub: 'يمسح بطاقة ابنه مرة واحدة' },
  { name: 'import', shot: 'import-light', title: 'طلابك من Excel في دقيقة' },
  { name: 'sync-scanner', shot: 'sync-scanner-light', title: 'جوال ثانٍ عند الباب', sub: 'جهاز «ماسح» للحضور فقط' },
  { name: 'scanner', shot: 'scanner-today-light', title: 'جوال ثانٍ عند الباب', sub: 'جهاز «ماسح» للحضور فقط' },
  { name: 'setup', shot: 'setup-half-light', title: 'جهّز برنامجك خطوة بخطوة' },
  { name: 'students-tools', shot: 'students-tools-light', title: 'أدوات التجهيز في مكان واحد' },
  { name: 'cards-new', shot: 'cards-new-light', title: 'اطبع البطاقات الجديدة فقط' },
  { name: 'honor-40', shot: 'honor-40-light', title: 'تحدي الأربعين يوماً', sub: 'لوحة الشرف تعدّ من يوم البداية' },
  { name: 'mosque-page', shot: 'mosque-page-light', title: 'خلف البطاقة: صفحة المسجد', sub: 'روابط المسجد وبوابة الأهل' },
  { name: 'desktop-honor', shot: 'desktop-honor-dark', title: 'لوحة شرف بعرض الشاشة', device: 'laptop' },
];

const r = await renderer({ chrome: opt.chrome, port: opt.cdpPort });
const done = [], skipped = [];
try {
  for (const m of MOCKUPS) {
    if (opt.only && !opt.only.has(m.name)) continue;
    const file = join(SCREENS, `${m.shot}.png`);
    if (!existsSync(file)) { skipped.push(`${m.name} (no ${m.shot}.png)`); continue; }
    const params = { shot: pathToFileURL(file).href, title: m.title, sub: m.sub || '', device: m.device || 'phone', bar: pixel(file, 6, 6) };
    for (const [suffix, w, h] of [['', 1080, 1350], ['-story', 1080, 1920]]) {
      await r.render('mockup', params, w, h, join(OUT, `${m.name}${suffix}.png`));
      done.push(`${m.name}${suffix}.png`);
      console.log('  ✓', `${m.name}${suffix}.png`);
    }
  }
} finally { await r.close(); }
console.log(`\n${done.length} mockups written to ${OUT}`);
if (skipped.length) console.log('Skipped: ' + skipped.join(', '));
