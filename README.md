<div dir="rtl">

# رجال الفجر

تطبيق ويب تقدّمي (PWA) **مجاني** لتسجيل حضور الطلاب لصلاة الفجر جماعةً بمسح بطاقة QR لكل طالب، مع تقارير ولوحات شرف
تُطبع وتُرسل إلى واتساب. يعمل على أندرويد وآيفون واللابتوب، و**دون إنترنت** بعد أول فتح، وكل البيانات محفوظة **على
الجهاز نفسه**.

**لماذا؟** لتشجيع الشباب على المحافظة على صلاة الفجر: المشرف يمسح طابور الطلاب في ثوانٍ، والتطبيق يحسب الحضور والغياب
بعدل، ويصنع لوحات شرف جميلة تُعلَّق في المسجد أو تُرسل لمجموعة الحلقة.

<p>
<img src="docs/images/today.png" width="240" alt="تقرير اليوم">
<img src="docs/images/honor-top-dark.png" width="240" alt="لوحة الأكثر حضوراً">
<img src="docs/images/student.png" width="240" alt="صفحة الطالب والروزنامة">
</p>
<img src="docs/images/desktop-honor.png" width="740" alt="لوحة الشرف على اللابتوب">

## المزايا

- **مسح سريع بالكاميرا** دون لمس الشاشة بين طالب وآخر: لون وصوت واهتزاز، منع التكرار في اليوم، فلاش للإضاءة الخافتة،
  وتسجيل يدوي لمن نسي بطاقته. يعمل على آيفون أيضاً.
- **حساب عادل للغياب**: يُحسب الغياب فقط في الأيام التي فُتح فيها التحضير، وبعد تاريخ تسجيل الطالب.
- **روزنامة لكل طالب** بالتقويمين الهجري (أم القرى، مع تعديل ±١) والميلادي، مع النسبة وأطول مواظبة.
- **تقرير اليوم** و**لوحتا شرف** (المشاركون / الأكثر حضوراً) أسبوعياً أو شهرياً، لكل الطلاب أو لحلقة، كصور جاهزة للنشر.
- **تقارير Excel** حقيقية من اليمين لليسار (ملخص، جدول الحضور، سجل).
- **واتساب**: إرسال الصور والتقارير إلى أي مجموعة أو محادثة، ورسائل لأولياء الأمور بقوالب قابلة للتعديل.
- **بطاقات QR للطباعة** بثلاثة تخطيطات على A4 (٨ بطاقات، بطاقة بنكية، ملصقات) مع علامات القص، أو صور عالية الدقة (ZIP).
- **هوية المسجد**: الاسم والشعار على اللوحات والبطاقات والتقارير.
- **لا تضيع البيانات**: حفظ فوري، نسخ احتياطي واستعادة (استبدال أو دمج بين أجهزة)، نسخة تلقائية قبل التصفير، وتذكير أسبوعي.
- مظهر فاتح وداكن، عربي بالكامل، يمكن الوصول إليه (تباين AA، أهداف لمس ٤٤ بكسل، لوحة مفاتيح وقارئ شاشة).

**دليل المستخدم المصوّر:** [docs/USER-GUIDE.md](docs/USER-GUIDE.md)

## التثبيت على الجوال

1. افتح رابط التطبيق (مثل `https://<اسم-الحساب>.github.io/fajr/`) مرة واحدة وأنت متصل بالإنترنت.
2. ثبّته على الشاشة الرئيسية:
   - **أندرويد (Chrome):** القائمة ⋮ ← «تثبيت التطبيق» أو «إضافة إلى الشاشة الرئيسية».
   - **آيفون (Safari فقط):** زر المشاركة ⬆︎ ← «إضافة إلى الشاشة الرئيسية» ← «إضافة».
   - **اللابتوب (Chrome أو Edge):** رمز التثبيت في شريط العنوان.
3. افتحه من الأيقونة؛ يعمل بعدها دون إنترنت. صفحة **الإعدادات ← تثبيت التطبيق** تشرح الخطوات بالصور.

**الأجهزة المدعومة:** آيفون/آيباد بنظام **iOS 15.4 أو أحدث** (Safari)، وأحدث إصدار من Chrome أو Edge أو Firefox أو Samsung
Internet. على متصفح أقدم تظهر صفحة «حدّث نظام الجهاز أو المتصفح» بدل التطبيق.

ثم اتبع [دليل المستخدم](docs/USER-GUIDE.md): بيانات المسجد، إضافة الطلاب، طباعة البطاقات، ثم المسح عند الفجر.

## النشر على GitHub Pages (مجاناً)

1. أنشئ حساباً مجانياً على <https://github.com> إن لم يكن لديك.
2. أنشئ مستودعاً جديداً (New repository) باسم مثل `fajr`، واجعله **Public** (الصفحات المجانية تتطلب ذلك).
3. ارفع ملفات المشروع إلى الفرع `main`:
   ```bash
   git init && git add . && git commit -m "first version"
   git branch -M main
   git remote add origin https://github.com/<اسم-حسابك>/fajr.git
   git push -u origin main
   ```
   (أو من صفحة المستودع: Add file ← Upload files، واسحب كل الملفات والمجلدات.)
4. في المستودع: **Settings ← Pages**، ثم تحت *Build and deployment* اختر *Deploy from a branch*،
   والفرع `main` والمجلد `/ (root)`، واضغط **Save**.
5. بعد دقيقة أو دقيقتين يظهر الرابط: `https://<اسم-حسابك>.github.io/fajr/` — افتحه على الجوال وثبّته.

كل المسارات نسبية (`./`)، فيعمل تحت مسار المستودع دون تعديل. الملف الفارغ `.nojekyll` يجب أن يُرفع معه (يمنع معالجة
الملفات بـ Jekyll؛ قد يكون مخفياً في مستعرض الملفات). يمكن نشر أكثر من تطبيق على الحساب نفسه دون تعارض.

للتجربة على جهازك دون نشر: `python3 -m http.server 8000` في مجلد المشروع، ثم افتح <http://localhost:8000> (الكاميرا تعمل
على `localhost` أو عبر HTTPS فقط).

### إصدار تحديث للهواتف

1. عدّل الملفات، ثم **ارفع رقم الإصدار في مكانين بالقيمة نفسها**: `js/version.js` ← `APP_VERSION = 'v1.1.0'` و`sw.js` ←
   `const VERSION = 'v1.1.0'` (`npm test` يفشل إن اختلفا، أو إن أضفت ملفاً جديداً ولم تضفه إلى `ASSETS` في `sw.js`).
   التفاصيل في [CONTRIBUTING.md](CONTRIBUTING.md#releasing-version-bump).
2. ارفع التغييرات إلى `main`.
3. عند فتح التطبيق متصلاً تظهر رسالة «يوجد تحديث جديد للتطبيق» بزر **تحديث**. البيانات لا تتأثر.

إن لم ترفع رقم الإصدار فلن تصل التغييرات إلى الهواتف المثبَّت عليها التطبيق.

## الوثائق

| الوثيقة | المحتوى |
|---|---|
| [docs/USER-GUIDE.md](docs/USER-GUIDE.md) | دليل المستخدم المصوّر (عربي) |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | البنية، نموذج البيانات، قواعد الدمج، العمل دون إنترنت، الأداء، التوسع (إنجليزي) |
| [CONTRIBUTING.md](CONTRIBUTING.md) | المساهمة: الإعداد، أسلوب الشيفرة، الاختبارات، إضافة شاشة |
| [CHANGELOG.md](CHANGELOG.md) | سجل الإصدارات |
| [SECURITY.md](SECURITY.md) | الخصوصية والإبلاغ عن الثغرات |
| [docs/TESTING.md](docs/TESTING.md) · [docs/UI-VERIFICATION.md](docs/UI-VERIFICATION.md) | الاختبار اليدوي على الأجهزة، والتحقق الآلي من الواجهة |

## الخصوصية

- كل البيانات (الطلاب وصورهم والحضور والإعدادات) **على جهازك فقط**، في ذاكرة المتصفح. لا خادم، لا حسابات، لا إحصاءات
  تتبّع، ولا يُرسل التطبيق أي بيانات إلى أي جهة.
- الإرسال إلى واتساب لا يحدث إلا حين تضغط الزر وتختار المحادثة بنفسك.
- ملف النسخة الاحتياطية يحوي بيانات الطلاب وأرقام أولياء الأمور: احفظه في مكان آمن ولا تنشره.

## النسخ الاحتياطي (مهم)

- خذ نسخة احتياطية أسبوعياً على الأقل (الإعدادات ← البيانات ← نسخة احتياطية) واحفظها خارج الجوال.
- ثبّت التطبيق على الشاشة الرئيسية: سفاري قد يحذف بيانات المواقع غير المثبتة بعد فترة دون استخدام.
- لا تستخدم التصفح الخاص (المتخفي).

## الترخيص

المشروع مرخَّص بترخيص **MIT** المفتوح (انظر [LICENSE](LICENSE)): يمكن لأي مسجد استخدامه وتعديله ومشاركته مجاناً. المكتبات والخط المضمَّنة لها تراخيص مفتوحة متساهلة: انظر
[vendor/LICENSES.md](vendor/LICENSES.md).

</div>

---

## For developers (English)

**Rijal al-Fajr** («رجال الفجر», "men of Fajr") is a free, offline-first Progressive Web App that records students'
attendance at the dawn (Fajr) prayer by scanning a QR card per student. It computes fair attendance/absence, shows a
monthly calendar per student (Hijri Umm al-Qura and Gregorian), produces honor boards and daily reports as images,
exports real Excel files, prints QR cards on A4, and shares to WhatsApp groups and parents — all in Arabic (RTL).

**No server, no accounts, no build step, no npm dependencies.** Plain HTML/CSS/ES modules; the data lives in the
browser's IndexedDB on the supervisor's device; a service worker makes it work fully offline.

### Structure

```
index.html, manifest.webmanifest, sw.js   entry page, PWA manifest, service worker (precache + update flow)
js/app.js                                  boot, theme, shell, router wiring
js/core/    pure logic (dates, attendance rules, honor boards, merge, backup format, …) — node-tested
js/data/    IndexedDB access (db.js) and the repository (repo.js), the only data reader/writer
js/ui/      DOM helpers, canvas/PNG rendering, camera, sharing, PWA glue
js/views/   one module per screen
css/        app.css (design tokens, light/dark themes, RTL via logical properties)
vendor/     jsQR, qrcode-generator, SheetJS (with licences)   fonts/  IBM Plex Sans Arabic   icons/  app icons
tests/      node tests, browser tests (tests/browser), end-to-end checks (tests/e2e), offline/update/perf checks
docs/       architecture, user guide, device checklist, UI verification, screenshots
```

Details: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

### Run

```bash
python3 -m http.server 8000      # any static server; open http://localhost:8000
```

Edit a file and reload. Node.js 22+ and Chromium/Chrome are only needed for the tests.

### Test

```bash
npm test                                   # node unit tests: pure logic, sw.js asset list/version, colour contrast
npm run test:browser                       # browser unit tests in headless Chromium → RESULT:PASS
npm run test:offline -- <url>              # every route offline → OFFLINE:PASS
npm run test:update -- <url>               # update toast → one reload, data kept → UPDATE:PASS
npm run test:e2e -- <url>                  # screens, flows, print, WhatsApp, a11y → VERIFY:PASS
npm run test:perf -- <url>                 # 1000 students × 365 days → PERF:PASS
```

`<url>` is a running static server (default `http://127.0.0.1:8765/`); `CHROME_BIN` selects the browser. CI runs
the node, browser, offline, update and accessibility checks on every push and pull request
(`.github/workflows/test.yml`). Manual device checklist: [docs/TESTING.md](docs/TESTING.md).

### Deploy

Publish the repository root as static files, e.g. GitHub Pages from `main` / `(root)` (steps in Arabic above). Every
release bumps `VERSION` in `sw.js` and `APP_VERSION` in `js/version.js` to the same value so installed apps update;
see [CONTRIBUTING.md](CONTRIBUTING.md#releasing-version-bump).

### Contribute

Read [CONTRIBUTING.md](CONTRIBUTING.md) (setup, dev hooks, code style, tests, releasing) and the
[changelog](CHANGELOG.md). Security issues: [SECURITY.md](SECURITY.md). Minimum platform: iOS/iPadOS 15.4 or a
current Chrome/Edge/Firefox/Samsung Internet (`crypto.randomUUID`, `structuredClone`).

### License

Released under the [MIT License](LICENSE).
Vendored libraries and fonts keep their own open licenses ([vendor/LICENSES.md](vendor/LICENSES.md),
`fonts/OFL.txt`).
