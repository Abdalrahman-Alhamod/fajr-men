[English](README.md) · **العربية**

<div dir="rtl" align="center">

<img src="icons/icon-192.png" width="96" height="96" alt="شعار رجال الفجر">

# رجال الفجر

**تطبيق مجاني يسجّل حضور الشباب لصلاة الفجر بمسح بطاقة QR، ويعمل دون إنترنت.**

**[افتح التطبيق](https://abdalrahman-alhamod.github.io/fajr-men/)** · **[دليل المسجد](https://abdalrahman-alhamod.github.io/fajr-men/guides/mosque.html)** · **[دليل ولي الأمر](https://abdalrahman-alhamod.github.io/fajr-men/guides/parent.html)**

[![release](https://img.shields.io/github/v/release/Abdalrahman-Alhamod/fajr-men?label=release)](https://github.com/Abdalrahman-Alhamod/fajr-men/releases/latest)
[![tests](https://img.shields.io/github/actions/workflow/status/Abdalrahman-Alhamod/fajr-men/test.yml?branch=main&label=tests)](https://github.com/Abdalrahman-Alhamod/fajr-men/actions/workflows/test.yml)
[![license MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
![offline-first PWA](https://img.shields.io/badge/offline--first-PWA-1f6f5c)

<img src="marketing/assets/gif/scan-demo.gif" width="300" alt="مسح ثلاث بطاقات متتالية بالكاميرا (بيانات تجريبية)">

</div>

<div dir="rtl">

## ما هو؟

تطبيق ويب تقدّمي (PWA) **مجاني ومفتوح المصدر (MIT)** لتسجيل حضور الطلاب لصلاة الفجر جماعةً بمسح بطاقة QR لكل طالب، مع تقارير
ولوحات شرف تُطبع وتُرسل إلى واتساب. واجهته عربية بالكامل. يعمل على أندرويد وآيفون واللابتوب، و**دون إنترنت** بعد أول فتح، وكل البيانات
محفوظة **على الجهاز نفسه**. دون حسابات ودون إعلانات ودون تتبّع.

**لماذا؟** لتشجيع الشباب على المحافظة على صلاة الفجر: المشرف يمسح طابور الطلاب في ثوانٍ، والتطبيق يحسب الحضور والغياب
بعدل، ويصنع لوحات شرف جميلة تُعلَّق في المسجد أو تُرسل لمجموعة الحلقة. وإن كان للمسجد أكثر من مشرف، تجعل **المزامنة**
(اختيارية) البيانات واحدة على جوالاتهم كلها.

للتعريف بالتطبيق: [صفحة التعريف](https://abdalrahman-alhamod.github.io/fajr-men/about/) · [سياسة الخصوصية](https://abdalrahman-alhamod.github.io/fajr-men/privacy.html) · [كل الأدلة](https://abdalrahman-alhamod.github.io/fajr-men/guides/)

<p>
<img src="docs/images/today.png" width="240" alt="تقرير اليوم">
<img src="docs/images/honor-top-dark.png" width="240" alt="لوحة الأكثر حضوراً">
<img src="docs/images/student.png" width="240" alt="صفحة الطالب والروزنامة">
</p>
<img src="docs/images/desktop-honor.png" width="740" alt="لوحة الشرف على اللابتوب">

## المزايا

- **مسح سريع بالكاميرا** دون لمس الشاشة بين طالب وآخر: لون وصوت واهتزاز، ومنع التكرار في اليوم، وفلاش للإضاءة الخافتة، وتسجيل يدوي لمن نسي بطاقته. يعمل على آيفون أيضاً.
- **حساب عادل للغياب**: يُحسب الغياب فقط في الأيام التي فُتح فيها التحضير، وبعد تاريخ تسجيل الطالب.
- **روزنامة لكل طالب** بالتقويمين الهجري (أم القرى، مع تعديل ±١) والميلادي، مع النسبة وأطول مواظبة.
- **تقرير اليوم ولوحتا الشرف** (المشاركون / الأكثر حضوراً) للأسبوع أو الشهر أو آخر ٤٠ يوماً أو ١٠٠ يوم، لكل الطلاب أو لحلقة، كصور جاهزة للنشر.
- **تحدي الأربعين يوماً**: «من تاريخ» في لوحة الشرف والتقارير يبدأ الأربعين (أو المئة) يوماً من يوم تختاره، مع «اليوم k من ٤٠» ما دام التحدي جارياً.
- **تقارير Excel** حقيقية من اليمين لليسار (ملخص، جدول الحضور، سجل)، والأشهر الميلادية بأسمائها الشامية (كانون الثاني، شباط، آذار…).
- **استيراد الطلاب من Excel** (xlsx أو CSV) مع نموذج جاهز ومعاينة لما سيُضاف وما يُتخطّى قبل الحفظ.
- **ترتيب قائمة الطلاب**: بالاسم، أو الأحدث إضافة، أو آخر تعديل، أو الأكثر والأقل حضوراً.
- **واتساب**: إرسال الصور والتقارير إلى أي مجموعة أو محادثة، ورسائل لأولياء الأمور بقوالب قابلة للتعديل.
- **بطاقات QR للطباعة** على A4 بمقاس يناسب غلافك (القياسية المُوصى بها ١٠ في الورقة، ومقاسات أخرى، ومقاس مخصص)، عمودية أو أفقية، مع علامات القص. على الوجه شعار المسجد بجانب صورة الطالب، ثم اسم المسجد و«رجال الفجر»، ثم الاسم والرمز؛ وعلى الوجه الخلفي شعار المسجد واسمه، ورمز واحد كبير لـ«صفحة المسجد» (كل روابطه أزراراً، وأولها بوابة الأهل، وشعاره مع المزامنة على البطاقات المطبوعة من ١٫١١)، ورقم التواصل، أو صور عالية الدقة (ZIP). وطباعة «الجديدة» فقط (من أُضيف أو تغيّرت صورته منذ آخر طباعة) من قائمة «أدوات» في الطلاب.
- **«تجهيز البرنامج»**: عند أول فتح قائمة خطوات تُعلَّم وحدها (اسم المسجد وشعاره، الطلاب، الصور، طباعة البطاقات).
- **هوية المسجد**: الاسم والشعار على اللوحات والبطاقات والتقارير.
- **بوابة الأهل**: يمسح وليّ الأمر بطاقة ابنه في [البوابة](https://abdalrahman-alhamod.github.io/fajr-men/parent/) فيتابع حضوره (تتطلب المزامنة).
- **مزامنة بين جوالات المشرفين** (اختيارية): مشفّرة من طرف إلى طرف ودون حسابات، لكل جوال دور: **مشرف** (كل شيء) أو **ماسح** (تسجيل الحضور فقط).
- **لا تضيع البيانات**: حفظ فوري، ونسخ احتياطي واستعادة (استبدال أو دمج بين أجهزة)، ونسخة تلقائية قبل التصفير، وتذكير أسبوعي.
- مظهر فاتح وداكن، عربي بالكامل، يمكن الوصول إليه (تباين AA، أهداف لمس ٤٤ بكسل، لوحة مفاتيح وقارئ شاشة).

## ابدأ في ٣ خطوات

1. **افتح الرابط** على الجوال وأنت متصل بالإنترنت: <https://abdalrahman-alhamod.github.io/fajr-men/>
2. **ثبّت التطبيق** على الشاشة الرئيسية (التفاصيل أدناه)؛ يعمل بعدها دون إنترنت.
3. **جهّز البرنامج**: اكتب اسم المسجد، وأضف الطلاب (يدوياً أو من Excel)، واطبع البطاقات، ثم امسحها عند الفجر. الخطوات كاملة في [دليل المسجد](https://abdalrahman-alhamod.github.io/fajr-men/guides/mosque.html). للمتطوعين على الباب: [دليل الماسح](https://abdalrahman-alhamod.github.io/fajr-men/guides/scanner.html). وللبطاقات الجاهزة للطباعة: [حقيبة المسجد](https://abdalrahman-alhamod.github.io/fajr-men/guides/kit.html).

### التثبيت على الجوال

- **أندرويد (Chrome):** القائمة ⋮ ← «تثبيت التطبيق» أو «إضافة إلى الشاشة الرئيسية».
- **آيفون (Safari فقط):** زر المشاركة ⬆︎ ← «إضافة إلى الشاشة الرئيسية» ← «إضافة».
- **اللابتوب (Chrome أو Edge):** رمز التثبيت في شريط العنوان.

افتحه من الأيقونة؛ يعمل بعدها دون إنترنت. صفحة **الإعدادات ← البيانات ← تثبيت التطبيق** تشرح الخطوات بالصور.

**الأجهزة المدعومة:** آيفون/آيباد بنظام **iOS 15.4 أو أحدث** (Safari)، وأحدث إصدار من Chrome أو Edge أو Firefox أو Samsung
Internet. على متصفح أقدم تظهر صفحة «حدّث نظام الجهاز أو المتصفح» بدل التطبيق.

## المزامنة بين جوالات المسجد (اختيارية)

للمسجد الذي يسجّل فيه أكثر من مشرف من جوالاتهم: جوال واحد يضغط **الإعدادات ← المزامنة ← «إنشاء مزامنة للمسجد»**،
والجوالات الأخرى تنضم بمسح رمز يظهر على شاشته («إضافة جهاز»)، كلٌّ **مشرفاً** (كل شيء) أو **ماسحاً** (تسجيل الحضور
فقط). بعدها تتزامن البيانات وحدها متى توفّر الإنترنت، والمسح لا ينتظر الإنترنت أبداً. قبل إرسال التقرير ينبّه التطبيق
إن لم تكتمل المزامنة. دون المزامنة يعمل التطبيق كما هو على جهاز واحد. الشرح الكامل: [دليل المسجد](https://abdalrahman-alhamod.github.io/fajr-men/guides/mosque.html).

> **الخصوصية:** تُشفَّر بيانات المسجد على الجهاز قبل رفعها، فلا يستطيع أحد غير أجهزتكم قراءتها، ولا صاحب الخادم.

المزامنة تحتاج خادماً صغيراً مجانياً (Cloudflare) يحفظ البيانات المشفّرة فقط. نشره، أو تشغيل خادم خاص بمسجدك:
[docs/SYNC-SERVER.md](docs/SYNC-SERVER.md).

## بوابة الأهل

يتابع أولياء الأمور حضور أبنائهم من جوالاتهم، دون تطبيق ودون حساب: يفتحون **[بوابة الأهل](https://abdalrahman-alhamod.github.io/fajr-men/parent/)**، ويضغطون «إضافة ابن» ويمسحون بطاقة الابن (البطاقة نفسها التي تُمسح عند الباب)، ثم يتأكدون من صورته واسمه وحلقته وحضور شهره، ويتابع الجوال الواحد أكثر من ابن. ويصلون إليها أيضاً من «صفحة المسجد» التي يفتحها رمز ظهر البطاقة. يشارك المشرف الرابط من الإعدادات ← المزامنة ← «بوابة الأهل». التفاصيل: [دليل ولي الأمر](https://abdalrahman-alhamod.github.io/fajr-men/guides/parent.html).

## الخصوصية

- كل البيانات (الطلاب وصورهم والحضور والإعدادات) **على جهازك**، في ذاكرة المتصفح. لا حسابات، لا إعلانات، لا إحصاءات تتبّع، ودون
  المزامنة لا يُرسل التطبيق أي بيانات إلى أي جهة.
- **مع المزامنة:** تُشفَّر بيانات المسجد على الجهاز قبل رفعها، فلا يستطيع أحد غير أجهزتكم قراءتها، ولا صاحب الخادم. يرى
  الخادم عدد السجلات وأحجامها وأوقات تعديلها، و**أسماء الأجهزة كما كُتبت** (غير مشفّرة) وعناوين IP للجوالات، لا أسماء
  الطلاب ولا أرقام أولياء الأمور. لذلك اختر للجهاز اسماً عاماً مثل «جوال المشرف ١». لا يدخل جوال إلا بمسح رمز من
  الجهاز الرئيسي، والجهاز الرئيسي يستطيع إزالة أي جوال.
- الإرسال إلى واتساب لا يحدث إلا حين تضغط الزر وتختار المحادثة بنفسك.
- ملف النسخة الاحتياطية يحوي بيانات الطلاب وأرقام أولياء الأمور: احفظه في مكان آمن ولا تنشره.
- **النسخ الاحتياطي (مهم):** خذ نسخة أسبوعياً على الأقل (الإعدادات ← البيانات ← نسخة احتياطية) واحفظها خارج الجوال. ثبّت التطبيق على الشاشة الرئيسية، فسفاري قد يحذف بيانات المواقع غير المثبتة بعد فترة دون استخدام. ولا تستخدم التصفح الخاص (المتخفي).

التفاصيل: [سياسة الخصوصية](https://abdalrahman-alhamod.github.io/fajr-men/privacy.html) · [SECURITY.md](SECURITY.md)

## الوثائق

| الوثيقة | المحتوى |
|---|---|
| [دليل المسجد](https://abdalrahman-alhamod.github.io/fajr-men/guides/mosque.html) | الدليل المصوّر لمشرفي المسجد (عربي) |
| [دليل الماسح](https://abdalrahman-alhamod.github.io/fajr-men/guides/scanner.html) · [دليل ولي الأمر](https://abdalrahman-alhamod.github.io/fajr-men/guides/parent.html) · [حقيبة المسجد](https://abdalrahman-alhamod.github.io/fajr-men/guides/kit.html) | أدلة المتطوعين وأولياء الأمور، وحقيبة الطباعة الجاهزة |
| [docs/USER-GUIDE.md](docs/USER-GUIDE.md) | دليل المستخدم المصوّر الكامل داخل المستودع (عربي) |
| [docs/SYNC-SERVER.md](docs/SYNC-SERVER.md) · [server/README.md](server/README.md) | خادم المزامنة: النشر، الاستضافة الذاتية، الحدود المجانية، الأسرار، نموذج التهديد (إنجليزي) |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | البنية، نموذج البيانات، قواعد الدمج، العمل دون إنترنت، الأداء، التوسع (إنجليزي) |
| [CONTRIBUTING.md](CONTRIBUTING.md) | المساهمة: الإعداد، أسلوب الشيفرة، الاختبارات، إضافة شاشة |
| [CHANGELOG.md](CHANGELOG.md) | سجل الإصدارات |
| [SECURITY.md](SECURITY.md) | سياسة الأمان والإبلاغ عن الثغرات |
| [docs/TESTING.md](docs/TESTING.md) · [docs/UI-VERIFICATION.md](docs/UI-VERIFICATION.md) | الاختبار اليدوي على الأجهزة، والتحقق الآلي من الواجهة |

## المساهمة والتواصل

- **المساهمة:** نرحّب بها؛ اقرأ [CONTRIBUTING.md](CONTRIBUTING.md) و[قواعد السلوك](CODE_OF_CONDUCT.md).
- **التواصل:** للأسئلة والأفكار [النقاشات (Discussions)](https://github.com/Abdalrahman-Alhamod/fajr-men/discussions)، وللأخطاء [بلاغ جديد](https://github.com/Abdalrahman-Alhamod/fajr-men/issues/new/choose). الثغرات الأمنية: [SECURITY.md](SECURITY.md).
- الإصدارات: [Releases](https://github.com/Abdalrahman-Alhamod/fajr-men/releases).

## التطوير

**دون حسابات ودون خطوة بناء ودون اعتماديات npm.** HTML وCSS ووحدات ES عادية؛ تُحفظ البيانات في IndexedDB على جهاز المشرف، ويجعل
service worker التطبيق يعمل دون إنترنت. المزامنة الاختيارية عبر صندوق بريد صغير مشفّر من طرف إلى طرف (Cloudflare Worker مع D1 في
الخطة المجانية، في `server/`)، ولا يرى الخادم أسماء ولا أرقام هواتف. البنية: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

### البنية

```
index.html, manifest.webmanifest, sw.js   entry page, PWA manifest, service worker (precache + update flow)
js/app.js                                  boot, theme, shell, router wiring
js/core/    pure logic (dates, attendance rules, honor boards, merge, backup format, ...), node-tested
js/data/    IndexedDB access (db.js) and the repository (repo.js), the only data reader/writer
js/ui/      DOM helpers, canvas/PNG rendering, camera, sharing, PWA glue
js/views/   one module per screen
parent/, js/parent/, css/parent.css       the parent portal (its own manifest and service worker)
css/        app.css (design tokens, light/dark themes, RTL via logical properties)
vendor/     jsQR, qrcode-generator, SheetJS (with licences)   fonts/  IBM Plex Sans Arabic   icons/  app icons
server/     the optional sync server (Cloudflare Worker + D1): handler, schema, wrangler.toml, deploy steps
tests/      node tests, browser tests (tests/browser), end-to-end checks (tests/e2e), offline/update/perf checks,
            sync server tests and a local dev sync server (tests/server)
docs/       architecture, user guide, device checklist, UI verification, screenshots
```

### التشغيل

```bash
python3 -m http.server 8000      # any static server; open http://localhost:8000
```

عدّل ملفاً وأعد التحميل. الكاميرا تعمل على `localhost` أو عبر HTTPS فقط. لا يلزم Node.js 22+ ولا Chromium/Chrome إلا للاختبارات.

### الاختبارات

```bash
npm test                                   # node unit tests: pure logic, sw.js asset list/version, colour contrast
npm run test:browser                       # browser unit tests in headless Chromium -> RESULT:PASS
npm run test:offline -- <url>              # every route offline -> OFFLINE:PASS
npm run test:update -- <url>               # update toast, one reload, data kept -> UPDATE:PASS
npm run test:e2e -- <url>                  # screens, flows, print, WhatsApp, a11y -> VERIFY:PASS
npm run test:perf -- <url>                 # 1000 students x 365 days -> PERF:PASS
npm run test:sync -- <url>                 # three phones (one scanner), the parent portal + a local sync server -> SYNC-E2E:PASS
```

`<url>` خادم ثابت يعمل (الافتراضي `http://127.0.0.1:8765/`)، و`CHROME_BIN` يحدّد المتصفح. قائمة الفحص اليدوي على الأجهزة: [docs/TESTING.md](docs/TESTING.md).

### التكامل المستمر (CI)

تشغّل GitHub Actions اختبارات node (ومنها اختبارات خادم المزامنة) واختبارات المتصفح والعمل دون إنترنت والتحديث وإمكانية الوصول
والمزامنة الشاملة عند كل push وpull request ([`.github/workflows/test.yml`](.github/workflows/test.yml)، [Actions](https://github.com/Abdalrahman-Alhamod/fajr-men/actions)).

### النشر والإصدار

انشر جذر المستودع ملفات ثابتة، مثلاً على GitHub Pages: **Settings ← Pages ← Deploy from a branch**، الفرع `main` والمجلد `/ (root)`.
كل المسارات نسبية فيعمل تحت مسار فرعي، ويجب رفع الملف الفارغ `.nojekyll`. لإيصال تحديث إلى الهواتف المثبَّت عليها التطبيق:
ارفع رقم الإصدار بالقيمة نفسها في مكانين، `APP_VERSION` في `js/version.js` و`VERSION` في `sw.js` (`npm test` يفشل إن اختلفا، أو إن
أضفت ملفاً جديداً ولم تضفه إلى `ASSETS` في `sw.js`)، ثم ارفع إلى `main`. تظهر في التطبيقات المفتوحة رسالة «يوجد تحديث جديد للتطبيق»
بزر **تحديث**، والبيانات لا تتأثر. التفاصيل في [CONTRIBUTING.md](CONTRIBUTING.md#releasing-version-bump).

الحد الأدنى: iOS/iPadOS 15.4 أو إصدار حديث من Chrome/Edge/Firefox/Samsung Internet.

## الترخيص

المشروع مرخَّص بترخيص **MIT** المفتوح (انظر [LICENSE](LICENSE)): يمكن لأي مسجد استخدامه وتعديله ومشاركته مجاناً. المكتبات والخط المضمَّنة لها تراخيص مفتوحة متساهلة: انظر [vendor/LICENSES.md](vendor/LICENSES.md) و`fonts/OFL.txt`.

</div>
