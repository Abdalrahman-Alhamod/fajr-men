<div dir="rtl" align="center">

<img src="icons/icon-192.png" width="96" height="96" alt="شعار رجال الفجر">

# رجال الفجر

**تطبيق مجاني يسجّل حضور الشباب لصلاة الفجر بمسح بطاقة QR، ويعمل دون إنترنت.**

[![افتح التطبيق](https://img.shields.io/badge/افتح_التطبيق-1f6f5c?style=for-the-badge)](https://abdalrahman-alhamod.github.io/fajr-men/) &nbsp;
[![دليل المسجد](https://img.shields.io/badge/دليل_المسجد-2b4c7e?style=for-the-badge)](https://abdalrahman-alhamod.github.io/fajr-men/guides/mosque.html) &nbsp;
[![دليل ولي الأمر](https://img.shields.io/badge/دليل_ولي_الأمر-6a4c93?style=for-the-badge)](https://abdalrahman-alhamod.github.io/fajr-men/guides/parent.html)

[![آخر إصدار](https://img.shields.io/github/v/release/Abdalrahman-Alhamod/fajr-men?label=%D8%A2%D8%AE%D8%B1%20%D8%A5%D8%B5%D8%AF%D8%A7%D8%B1)](https://github.com/Abdalrahman-Alhamod/fajr-men/releases/latest)
[![الاختبارات](https://img.shields.io/github/actions/workflow/status/Abdalrahman-Alhamod/fajr-men/test.yml?branch=main&label=tests)](https://github.com/Abdalrahman-Alhamod/fajr-men/actions/workflows/test.yml)
[![الترخيص: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
![offline-first](https://img.shields.io/badge/offline--first-PWA-1f6f5c)

<img src="marketing/assets/gif/scan-demo.gif" width="300" alt="مسح ثلاث بطاقات متتالية بالكاميرا (بيانات تجريبية)">

</div>

<div dir="rtl">

تطبيق ويب تقدّمي (PWA) **مجاني ومفتوح المصدر** لتسجيل حضور الطلاب لصلاة الفجر جماعةً بمسح بطاقة QR لكل طالب، مع تقارير
ولوحات شرف تُطبع وتُرسل إلى واتساب. يعمل على أندرويد وآيفون واللابتوب، و**دون إنترنت** بعد أول فتح، وكل البيانات
محفوظة **على الجهاز نفسه**. دون حسابات ودون إعلانات ودون تتبّع.

**لماذا؟** لتشجيع الشباب على المحافظة على صلاة الفجر: المشرف يمسح طابور الطلاب في ثوانٍ، والتطبيق يحسب الحضور والغياب
بعدل، ويصنع لوحات شرف جميلة تُعلَّق في المسجد أو تُرسل لمجموعة الحلقة. وإن كان للمسجد أكثر من مشرف، تجعل **المزامنة**
(اختيارية) البيانات واحدة على جوالاتهم كلها.

للتعريف بالتطبيق: [صفحة التعريف](https://abdalrahman-alhamod.github.io/fajr-men/about/) · [سياسة الخصوصية](https://abdalrahman-alhamod.github.io/fajr-men/privacy.html)

<p>
<img src="docs/images/today.png" width="240" alt="تقرير اليوم">
<img src="docs/images/honor-top-dark.png" width="240" alt="لوحة الأكثر حضوراً">
<img src="docs/images/student.png" width="240" alt="صفحة الطالب والروزنامة">
</p>
<img src="docs/images/desktop-honor.png" width="740" alt="لوحة الشرف على اللابتوب">

## المزايا

- **مسح سريع بالكاميرا** دون لمس الشاشة بين طالب وآخر: لون وصوت واهتزاز، ومنع التكرار في اليوم، وتسجيل يدوي لمن نسي بطاقته.
- **حساب عادل للغياب**: يُحسب الغياب فقط في الأيام التي فُتح فيها التحضير، وبعد تاريخ تسجيل الطالب.
- **تقرير اليوم ولوحات الشرف** (المشاركون / الأكثر حضوراً) أسبوعياً أو شهرياً، كصور جاهزة للنشر، مع تقارير Excel حقيقية من اليمين لليسار.
- **واتساب**: إرسال الصور والتقارير إلى أي مجموعة أو محادثة، ورسائل لأولياء الأمور بقوالب قابلة للتعديل.
- **«تجهيز البرنامج»**: عند أول فتح قائمة خطوات تُعلَّم وحدها (اسم المسجد وشعاره، الطلاب، الصور، طباعة البطاقات)، ويمكنك اختيار «لن نستخدم الصور».
- **بطاقات QR للطباعة** على A4 بمقاس يناسب غلافك، عمودية أو أفقية، مع علامات القص والوجه الخلفي، وطباعة «الجديدة» فقط (من أُضيف أو تغيّرت صورته منذ آخر طباعة) من قائمة «أدوات» في الطلاب.
- **صفحة ولي الأمر** (من الإصدار ١٫٦٫٠): على ظهر كل بطاقة رمز QR يمسحه ولي الأمر بكاميرا جواله ليرى حضور ابنه ولوحة الشرف، دون تطبيق ودون حساب.
- **مزامنة بين جوالات المشرفين** (اختيارية): مشفّرة من طرف إلى طرف ودون حسابات، لكل جوال دور: **مشرف** (كل شيء) أو **ماسح** (تسجيل الحضور فقط).
- **لا تضيع البيانات**: حفظ فوري، ونسخ احتياطي واستعادة، ونسخة تلقائية قبل التصفير، وتذكير أسبوعي.

<details>
<summary><b>كل المزايا</b></summary>

- **مسح سريع بالكاميرا**: لون وصوت واهتزاز، منع التكرار في اليوم، فلاش للإضاءة الخافتة، وتسجيل يدوي لمن نسي بطاقته. يعمل على آيفون أيضاً.
- **حساب عادل للغياب**: يُحسب الغياب فقط في الأيام التي فُتح فيها التحضير، وبعد تاريخ تسجيل الطالب.
- **روزنامة لكل طالب** بالتقويمين الهجري (أم القرى، مع تعديل ±١) والميلادي، مع النسبة وأطول مواظبة.
- **تقرير اليوم** و**لوحتا شرف** (المشاركون / الأكثر حضوراً) أسبوعياً أو شهرياً، لكل الطلاب أو لحلقة، كصور جاهزة للنشر.
- **تقارير Excel** حقيقية من اليمين لليسار (ملخص، جدول الحضور، سجل).
- **استيراد الطلاب من Excel** (xlsx أو CSV) عند البدء، مع نموذج جاهز ومعاينة لما سيُضاف وما يُتخطّى قبل الحفظ.
- **ترتيب قائمة الطلاب**: بالاسم، أو الأحدث إضافة، أو آخر تعديل (لإعادة طباعة بطاقات من تغيّرت صورهم)، أو الأكثر والأقل حضوراً.
- **واتساب**: إرسال الصور والتقارير إلى أي مجموعة أو محادثة، ورسائل لأولياء الأمور بقوالب قابلة للتعديل.
- **بطاقات QR للطباعة** على A4 بمقاس يناسب غلافك (القياسية المُوصى بها ١٠ في الورقة، ومقاسات أخرى، ومقاس مخصص)، عمودية أو أفقية، مع علامات القص والوجه الخلفي بروابط التواصل، أو صور عالية الدقة (ZIP).
- **صفحة ولي الأمر** (من الإصدار ١٫٦٫٠): مع المزامنة يحمل ظهر كل بطاقة رمز QR خاصاً بالطالب؛ يمسحه ولي الأمر بكاميرا جواله فيرى حضور ابنه هذا الشهر والشهر السابق ولوحة الشرف، مشفّراً بمفتاح خاص بكل طالب. **من يحمل البطاقة يرى حضور الطالب.**
- **هوية المسجد**: الاسم والشعار على اللوحات والبطاقات والتقارير.
- **مزامنة بين جوالات المشرفين** (اختيارية): كلٌّ يمسح على جواله، وتصبح البيانات واحدة على الجميع، مشفّرة، ودون حسابات. لكل جوال نوع: **مشرف** (كل شيء) أو **ماسح** (تسجيل الحضور فقط، لجوال الباب أو المتطوّع).
- **لا تضيع البيانات**: حفظ فوري، نسخ احتياطي واستعادة (استبدال أو دمج بين أجهزة)، نسخة تلقائية قبل التصفير، وتذكير أسبوعي.
- مظهر فاتح وداكن، عربي بالكامل، يمكن الوصول إليه (تباين AA، أهداف لمس ٤٤ بكسل، لوحة مفاتيح وقارئ شاشة).

</details>

**دليل المستخدم المصوّر:** [docs/USER-GUIDE.md](docs/USER-GUIDE.md)

## ابدأ في ٣ خطوات

1. **افتح الرابط** على الجوال وأنت متصل بالإنترنت: <https://abdalrahman-alhamod.github.io/fajr-men/>
2. **ثبّت التطبيق** على الشاشة الرئيسية (التفاصيل أدناه)؛ يعمل بعدها دون إنترنت.
3. **جهّز البرنامج**: اكتب اسم المسجد، وأضف الطلاب (يدوياً أو من Excel)، واطبع البطاقات، ثم امسحها عند الفجر. الخطوات كاملة في [دليل المسجد](https://abdalrahman-alhamod.github.io/fajr-men/guides/mosque.html) و[دليل المستخدم](docs/USER-GUIDE.md).

## التثبيت على الجوال

1. افتح رابط التطبيق (مثل `https://<اسم-الحساب>.github.io/<اسم-المستودع>/`) مرة واحدة وأنت متصل بالإنترنت.
2. ثبّته على الشاشة الرئيسية:
   - **أندرويد (Chrome):** القائمة ⋮ ← «تثبيت التطبيق» أو «إضافة إلى الشاشة الرئيسية».
   - **آيفون (Safari فقط):** زر المشاركة ⬆︎ ← «إضافة إلى الشاشة الرئيسية» ← «إضافة».
   - **اللابتوب (Chrome أو Edge):** رمز التثبيت في شريط العنوان.
3. افتحه من الأيقونة؛ يعمل بعدها دون إنترنت. صفحة **الإعدادات ← البيانات ← تثبيت التطبيق** تشرح الخطوات بالصور.

**الأجهزة المدعومة:** آيفون/آيباد بنظام **iOS 15.4 أو أحدث** (Safari)، وأحدث إصدار من Chrome أو Edge أو Firefox أو Samsung
Internet. على متصفح أقدم تظهر صفحة «حدّث نظام الجهاز أو المتصفح» بدل التطبيق.

ثم اتبع [دليل المستخدم](docs/USER-GUIDE.md): بيانات المسجد، إضافة الطلاب، طباعة البطاقات، ثم المسح عند الفجر.

## المزامنة بين جوالات المسجد (اختيارية)

للمسجد الذي يسجّل فيه أكثر من مشرف من جوالاتهم: جوال واحد يضغط **الإعدادات ← المزامنة ← «إنشاء مزامنة للمسجد»**،
والجوالات الأخرى تنضم بمسح رمز يظهر على شاشته («إضافة جهاز»)، كلٌّ **مشرفاً** (كل شيء) أو **ماسحاً** (تسجيل الحضور
فقط). بعدها تتزامن البيانات وحدها متى توفّر الإنترنت، والمسح
لا ينتظر الإنترنت أبداً. قبل إرسال التقرير ينبّه التطبيق إن لم تكتمل المزامنة. دون المزامنة يعمل التطبيق كما هو على جهاز
واحد. الشرح الكامل: [دليل المستخدم ← المزامنة](docs/USER-GUIDE.md#١٠-المزامنة-بين-جوالات-المسجد).

ومع المزامنة يحمل ظهر كل بطاقة **رمز ولي الأمر**: يمسحه بكاميرا جواله فيرى حضور ابنه ولوحة الشرف، وتتحدّث الصفحة بعد
مزامنة أجهزة المشرفين (كل ٣٠ دقيقة على الأكثر). يمكن إيقافه من «خيارات الطباعة» في صفحة بطاقات QR. التفاصيل:
[دليل المستخدم ← صفحة ولي الأمر](docs/USER-GUIDE.md#صفحة-ولي-الأمر).

> **الخصوصية:** تُشفَّر بيانات المسجد على الجهاز قبل رفعها، فلا يستطيع أحد غير أجهزتكم قراءتها — ولا صاحب الخادم.

المزامنة تحتاج خادماً صغيراً مجانياً (Cloudflare) يحفظ البيانات المشفّرة فقط. نشره، أو تشغيل خادم خاص بمسجدك:
[docs/SYNC-SERVER.md](docs/SYNC-SERVER.md).

## الخصوصية

- كل البيانات (الطلاب وصورهم والحضور والإعدادات) **على جهازك**، في ذاكرة المتصفح. لا حسابات، لا إعلانات، لا إحصاءات تتبّع، ودون
  المزامنة لا يُرسل التطبيق أي بيانات إلى أي جهة.
- **مع المزامنة:** تُشفَّر بيانات المسجد على الجهاز قبل رفعها، فلا يستطيع أحد غير أجهزتكم قراءتها — ولا صاحب الخادم. يرى
  الخادم عدد السجلات وأحجامها وأوقات تعديلها، و**أسماء الأجهزة كما كُتبت** (غير مشفّرة) وعناوين IP للجوالات — لا أسماء
  الطلاب ولا أرقام أولياء الأمور. لذلك اختر للجهاز اسماً عاماً مثل «جوال المشرف ١». لا يدخل جوال إلا بمسح رمز من
  الجهاز الرئيسي، والجهاز الرئيسي يستطيع إزالة أي جوال.
- **صفحة ولي الأمر:** مشفّرة بمفتاح خاص بكل طالب لا يوجد إلا في رمز بطاقته، والخادم لا يحفظ إلا نصاً مشفّراً. **من يحمل البطاقة يرى حضور الطالب** (وأسماء من في لوحة الشرف)، فلتُسلَّم البطاقة لوليّ الأمر ولا تُنشر صور ظهر البطاقات.
- الإرسال إلى واتساب لا يحدث إلا حين تضغط الزر وتختار المحادثة بنفسك.
- ملف النسخة الاحتياطية يحوي بيانات الطلاب وأرقام أولياء الأمور: احفظه في مكان آمن ولا تنشره.

التفاصيل: [سياسة الخصوصية](https://abdalrahman-alhamod.github.io/fajr-men/privacy.html) · [SECURITY.md](SECURITY.md) · [docs/SYNC-SERVER.md](docs/SYNC-SERVER.md)

## النسخ الاحتياطي (مهم)

- خذ نسخة احتياطية أسبوعياً على الأقل (الإعدادات ← البيانات ← نسخة احتياطية) واحفظها خارج الجوال.
- ثبّت التطبيق على الشاشة الرئيسية: سفاري قد يحذف بيانات المواقع غير المثبتة بعد فترة دون استخدام.
- لا تستخدم التصفح الخاص (المتخفي).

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
| [docs/SYNC-SERVER.md](docs/SYNC-SERVER.md) · [server/README.md](server/README.md) | خادم المزامنة: النشر، الاستضافة الذاتية، الحدود المجانية، الأسرار، نموذج التهديد (إنجليزي) |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | البنية، نموذج البيانات، قواعد الدمج، العمل دون إنترنت، الأداء، التوسع (إنجليزي) |
| [CONTRIBUTING.md](CONTRIBUTING.md) | المساهمة: الإعداد، أسلوب الشيفرة، الاختبارات، إضافة شاشة |
| [CHANGELOG.md](CHANGELOG.md) | سجل الإصدارات |
| [SECURITY.md](SECURITY.md) | الخصوصية والإبلاغ عن الثغرات |
| [docs/TESTING.md](docs/TESTING.md) · [docs/UI-VERIFICATION.md](docs/UI-VERIFICATION.md) | الاختبار اليدوي على الأجهزة، والتحقق الآلي من الواجهة |

## المساهمة والترخيص والتواصل

- **المساهمة:** نرحّب بها؛ اقرأ [CONTRIBUTING.md](CONTRIBUTING.md) و[قواعد السلوك](CODE_OF_CONDUCT.md).
- **الترخيص:** المشروع مرخَّص بترخيص **MIT** المفتوح (انظر [LICENSE](LICENSE)): يمكن لأي مسجد استخدامه وتعديله ومشاركته مجاناً. المكتبات والخط المضمَّنة لها تراخيص مفتوحة متساهلة: انظر [vendor/LICENSES.md](vendor/LICENSES.md).
- **التواصل:** للأسئلة والأفكار [النقاشات (Discussions)](https://github.com/Abdalrahman-Alhamod/fajr-men/discussions)، وللأخطاء [بلاغ جديد](https://github.com/Abdalrahman-Alhamod/fajr-men/issues/new/choose). الثغرات الأمنية: [SECURITY.md](SECURITY.md).

</div>

---

## English summary

**Rijal al-Fajr** («رجال الفجر») is a free, open-source (MIT), offline-first Arabic (RTL) Progressive Web App for mosque
supervisors to record youth attendance at the Fajr prayer programme by scanning a QR card per student.
Live app: <https://abdalrahman-alhamod.github.io/fajr-men/> · [Landing page](https://abdalrahman-alhamod.github.io/fajr-men/about/) · [Privacy](https://abdalrahman-alhamod.github.io/fajr-men/privacy.html)

- Works offline after the first visit on Android, iPhone and laptop; data stays on the device (IndexedDB). No accounts, no ads, no tracking.
- Fair absence counting, per-student Hijri/Gregorian calendars, honor boards and daily reports as images, real RTL Excel reports, Excel/CSV import, printable QR cards, WhatsApp sharing.
- Optional end-to-end encrypted sync between supervisors' phones (a free Cloudflare Worker you can self-host) with device roles «مشرف» (supervisor) and «ماسح» (scanner-only); a read-only parent page opened by the QR on the back of each card (v1.6.0).
- Questions and ideas: [Discussions](https://github.com/Abdalrahman-Alhamod/fajr-men/discussions). Bugs: [Issues](https://github.com/Abdalrahman-Alhamod/fajr-men/issues/new/choose).

## For developers (English)

**Rijal al-Fajr** («رجال الفجر», "men of Fajr") is a free, offline-first Progressive Web App that records students'
attendance at the dawn (Fajr) prayer by scanning a QR card per student. It computes fair attendance/absence, shows a
monthly calendar per student (Hijri Umm al-Qura and Gregorian), produces honor boards and daily reports as images,
imports the student list from an Excel/CSV file, exports real Excel files, prints QR cards on A4, and shares to WhatsApp groups and parents — all in Arabic (RTL). A first-run «تجهيز البرنامج» checklist guides the setup. With sync on, each card's back carries a QR that opens a read-only, end-to-end encrypted parent page (`parent.html`) with that child's attendance and the honor board.

**No accounts, no build step, no npm dependencies.** Plain HTML/CSS/ES modules; the data lives in the browser's
IndexedDB on the supervisor's device; a service worker makes it work fully offline. **Optional multi-device sync**
keeps the phones of one mosque's supervisors in step through a small end-to-end encrypted mailbox (a Cloudflare
Worker + D1 on the free plan, in `server/`); the server never sees names or phone numbers. Deploying it and
self-hosting: [docs/SYNC-SERVER.md](docs/SYNC-SERVER.md).

### Structure

```
index.html, manifest.webmanifest, sw.js   entry page, PWA manifest, service worker (precache + update flow)
js/app.js                                  boot, theme, shell, router wiring
js/core/    pure logic (dates, attendance rules, honor boards, merge, backup format, …) — node-tested
js/data/    IndexedDB access (db.js) and the repository (repo.js), the only data reader/writer
js/ui/      DOM helpers, canvas/PNG rendering, camera, sharing, PWA glue
js/views/   one module per screen
parent.html, js/parent/, css/parent.css    the read-only parent page (card-back QR, with sync)
css/        app.css (design tokens, light/dark themes, RTL via logical properties)
vendor/     jsQR, qrcode-generator, SheetJS (with licences)   fonts/  IBM Plex Sans Arabic   icons/  app icons
server/     the optional sync server (Cloudflare Worker + D1): handler, schema, wrangler.toml, deploy steps
tests/      node tests, browser tests (tests/browser), end-to-end checks (tests/e2e), offline/update/perf checks,
            sync server tests and a local dev sync server (tests/server)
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
npm run test:sync -- <url>                 # three phones (one «ماسح»), the parent page + a local sync server → SYNC-E2E:PASS
```

`<url>` is a running static server (default `http://127.0.0.1:8765/`); `CHROME_BIN` selects the browser. CI runs
the node (including the sync server's handler tests), browser, offline, update, accessibility and sync end-to-end
checks on every push and pull request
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
