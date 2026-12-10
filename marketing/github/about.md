# إعدادات صفحة المستودع على GitHub

يُطبَّق أغلبها آلياً بالسكربت `apply.sh` (الوصف، الموقع، المواضيع، تفعيل النقاشات، التسميات)، والباقي من واجهة الويب (آخر القسم).

## Description (أقل من ٣٥٠ حرفاً؛ الإنجليزية أولاً كما في README)

```
Rijal al-Fajr: a free offline PWA for Fajr prayer attendance with QR cards, honor boards, WhatsApp reports, encrypted sync and a parent portal. رجال الفجر — تطبيق مجاني لتسجيل حضور الشباب لصلاة الفجر بمسح بطاقات QR، مع لوحات شرف وتقارير واتساب وبوابة للأهل، يعمل دون إنترنت.
```

## Website

```
https://abdalrahman-alhamod.github.io/fajr-men/about/
```

(إن لم تُنشر صفحة التعريف بعد فاستعمل رابط التطبيق: `https://abdalrahman-alhamod.github.io/fajr-men/`، وعدّل المتغير `HOMEPAGE` في `apply.sh`.)

## Topics

`pwa` `offline-first` `arabic` `rtl` `mosque` `islamic` `attendance` `qr-code` `hijri-calendar` `indexeddb` `end-to-end-encryption` `cloudflare-workers` `whatsapp` `vanilla-js`

## Social preview (من الواجهة فقط)

Settings ← General ← Social preview ← Edit ← Upload an image، واختر:
`marketing/assets/social/github-social-1280x640.png` (١٢٨٠×٦٤٠، أقل من ١ ميغابايت). تظهر عند مشاركة رابط المستودع في واتساب وفيسبوك.

## Discussions

يفعّلها `apply.sh`، أما التصنيفات فتُنشأ من الواجهة: Discussions ← زر القلم بجانب Categories ← New category.

| التصنيف | النوع | الوصف |
|---|---|---|
| 📣 الإعلانات / Announcements | Announcement | إصدارات جديدة وأخبار المشروع (للمشرفين فقط). |
| ❓ أسئلة المساجد / Mosque Q&A | Question / Answer | كيف أجهّز البرنامج؟ كيف أطبع البطاقات؟ اسأل هنا. |
| 💡 أفكار / Ideas | Open-ended | اقتراحات لتحسين التطبيق. |
| 🕌 تجارب المساجد / Show and tell | Open-ended | شاركنا كيف يستخدم مسجدكم التطبيق (دون أسماء أو صور أطفال). |
| 🛠 للمطوّرين / Development | Open-ended | نقاش تقني: الشيفرة، المزامنة، الخادم. |

### نص منشور الترحيب (ثبّته في تصنيف الإعلانات)

العنوان: `مرحباً بكم في رجال الفجر`

```
السلام عليكم ورحمة الله وبركاته،

«رجال الفجر» تطبيق مجاني ومفتوح المصدر لتسجيل حضور الشباب لصلاة الفجر بمسح بطاقة QR لكل طالب. يعمل دون إنترنت، وبيانات المسجد تبقى على جهازه، دون حسابات ودون إعلانات.

هنا يمكنك:
- أن تسأل عن طريقة التجهيز والطباعة والمسح (تصنيف «أسئلة المساجد»).
- أن تقترح ما ينفع مسجدك (تصنيف «أفكار»).
- أن تحكي كيف يعمل التطبيق عندكم (تصنيف «تجارب المساجد»).

ابدأ من هنا: https://abdalrahman-alhamod.github.io/fajr-men/
دليل المسجد: https://abdalrahman-alhamod.github.io/fajr-men/guides/mosque.html

رجاء: لا تنشروا أسماء الطلاب ولا أرقام أولياء الأمور ولا صور الأطفال في أي نقاش، فهذه الصفحة عامة.

Welcome! Rijal al-Fajr is a free, open-source, offline-first app for recording Fajr prayer attendance with QR cards. Ask, suggest and share here, and please never post students' names, phone numbers or photos.
```

## Labels

يُنشئها `apply.sh` (`bug` و`enhancement` و`question` موجودة عادةً ولا تتغيّر):

| الاسم | اللون | الوصف |
|---|---|---|
| good first issue | 7057ff | مناسبة للمساهم الجديد / Good for newcomers |
| help wanted | 008672 | نرحّب بمساعدتكم / Extra attention is needed |
| documentation | 0075ca | الأدلة والتوثيق / Guides and docs |
| mosque-feedback | 1f6f5c | ملاحظة من مسجد يستخدم التطبيق / Feedback from a mosque |
| sync | 1d76db | المزامنة والخادم / Sync and server |
| parent-portal | 6a4c93 | بوابة الأهل / Parent portal |
| accessibility | fbca04 | إتاحة الوصول / Accessibility |
| print-cards | c5def5 | طباعة البطاقات / Card printing |
| arabic-copy | f9d0c4 | صياغة النصوص العربية / Arabic wording |
| ios | bfd4f2 | خاص بآيفون / iPhone-specific |
| android | a4d06b | خاص بأندرويد / Android-specific |

## من الواجهة يدوياً

1. **Social preview**: رفع الصورة (أعلاه).
2. **Discussions categories** والمنشور الترحيبي (أعلاه).
3. **Private vulnerability reporting**: Settings ← Code security ← Private vulnerability reporting ← Enable.
4. **Releases**: تأكد من إظهار Releases في العمود الجانبي، وأخفِ Packages وEnvironments إن كانت فارغة (زر الترس بجانب About).
5. **Pages**: يبقى النشر من `main` / `(root)` كما هو.
