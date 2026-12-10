# قائمة صاحب المشروع: ما بقي بيدك فقط

كل ما يمكن تجهيزه بالملفات جاهز في هذا المجلد. هذه القائمة هي الخطوات التي تحتاج حساباتك أو صوتك أو قرارك. نفّذها بالترتيب، وكل خطوة تشير إلى الملف الجاهز لها.
الخطة التفصيلية والأسباب موجودة في [LAUNCH-GUIDE.md](LAUNCH-GUIDE.md).

## الأسبوع ٠: التجهيز (ساعتان تقريباً)

- [ ] **GitHub: حقول About والوسوم**
  - شغّل `GH_TOKEN=… bash marketing/github/apply.sh`.
  - النص موجود في [github/about.md](github/about.md).
- [ ] **GitHub: صورة المشاركة**
  - من Settings ← Social preview، ارفع `marketing/assets/social/github-social-1280x640.png`.
  - إن لم تجد الصورة، شغّل `node marketing/tools/all.mjs` أولاً.
- [ ] **GitHub: صفحات الإصدارات**
  - مرة واحدة فقط، ودون أي مفتاح: GitHub ← تبويب **Actions** ← **release** ← **Run workflow** ← فعّل **all** ← Run.
  - يُنشئ صفحة لكل إصدار من v1.0.0 حتى آخر إصدار، ويحدّث الموجود منها بدل تكراره.
  - بعدها تُنشأ صفحة كل إصدار جديد تلقائياً عند دفع وسمه (tag)، بعد نجاح كل الاختبارات.
- [ ] **صفحة فيسبوك**
  - أنشئها باتباع [copy/facebook/page-setup.md](copy/facebook/page-setup.md): الاسم، الوصف، الزر، الصور من `assets/social/`.
- [ ] **قناة واتساب ومجموعة الدعم**
  - القناة: [copy/whatsapp/channel-setup.md](copy/whatsapp/channel-setup.md).
  - قواعد مجموعة الدعم: [copy/whatsapp/support-group-rules.md](copy/whatsapp/support-group-rules.md).
- [ ] **قناة يوتيوب**
  - أنشئها باتباع [copy/youtube/channel-setup.md](copy/youtube/channel-setup.md).
- [ ] **روابط صفحة التعريف**
  - ضع روابط يوتيوب وفيسبوك وقناة واتساب في كائن `SITE` أعلى [../about/index.html](../about/index.html).
  - الرابط الفارغ يُخفي زرّه، فلا يظهر للزائر أي زر معطّل.

## الأسبوع ١: الفيديوهات

- [ ] **راجع المقاطع المُنتَجة آلياً**
  - مكانها `marketing/assets/video/`، وفيها لقطات الشاشة والترجمة جاهزة.
  - ملاحظات الإنتاج: [copy/video-scripts/00-production-notes.md](copy/video-scripts/00-production-notes.md).
- [ ] **سجّل التعليق الصوتي** لكل فيديو من نصّه في `copy/video-scripts/NN-*.md`.
  - بصوتك أو بصوت إمام تعرفه، أصدق من أي صوت آلي.
- [ ] **ارفع الفيديوهات العشرة**
  - العنوان والوصف والوسوم جاهزة لكل فيديو في `copy/youtube/videos/`.
  - ارفع ملف الترجمة `.ar.srt` المطابق مع كل فيديو.
- [ ] **ضع رابط فيديو التعريف** (60 ثانية) في `SITE.youtubeIntro`.

## الأسابيع ٢–٦: النشر والوصول

- [ ] **فيسبوك**
  - انشر أول ١٠ منشورات من [copy/facebook/first-10-posts.md](copy/facebook/first-10-posts.md).
  - ثم اتبع [copy/facebook/calendar-12-weeks.md](copy/facebook/calendar-12-weeks.md).
- [ ] **المساجد مباشرة**
  - رسالة الإمام: [copy/outreach/imam-message.md](copy/outreach/imam-message.md).
  - عُدّة المسجد المطبوعة: `marketing/print/` و[../guides/kit.html](../guides/kit.html).
  - المتابعة: [copy/outreach/follow-up-messages.md](copy/outreach/follow-up-messages.md).
- [ ] **الجمعيات ومراكز التحفيظ:** [copy/outreach/association-pitch.md](copy/outreach/association-pitch.md).
- [ ] **مجموعات فيسبوك:** [copy/facebook/groups-outreach.md](copy/facebook/groups-outreach.md)، مجموعتان في الأسبوع على الأكثر.
- [ ] **المجتمعات التقنية**
  - النصوص الجاهزة: Show HN وdev.to وReddit وLinkedIn وX وProduct Hunt، في `copy/tech-community/`.
  - انشرها في أيام مختلفة، لا في يوم واحد.
- [ ] **البيان الصحفي:** [copy/press/](copy/press/)، بالعربية والإنجليزية.
- [ ] **أدلة PWA:** [copy/stores/pwa-directories.md](copy/stores/pwa-directories.md).

## قرارات تنتظرك

- [ ] **Google Play عبر TWA؟**
  - النص جاهز في [copy/stores/play-store-listing.md](copy/stores/play-store-listing.md).
  - يكلّف رسوم حساب المطوّر لمرة واحدة ومراجعة Google.
- [ ] **إعلانات فيسبوك مدفوعة؟** الخيارات والميزانيات في [copy/facebook/ads.md](copy/facebook/ads.md). يُفضّل الانتظار حتى تشهد ١٠ مساجد.
- [ ] **النشر في r/islam؟** قواعد المنتدى صارمة في الترويج، فاقرأها قبل النشر. النص جاهز في [copy/tech-community/reddit.md](copy/tech-community/reddit.md).
- [ ] **نموذج الملاحظات**
  - أنشئه من [copy/feedback/feedback-form.md](copy/feedback/feedback-form.md).
  - ضع رابطه في `SITE` وفي رسائل المتابعة.

## كل شهر

- [ ] **راجع المقاييس** الواردة في [copy/feedback/metrics.md](copy/feedback/metrics.md)، فهي لا تتطلب تتبّع أي مستخدم.
- [ ] **مع كل إصدار جديد**
  - أضف `github/releases/vX.Y.Z.md` (اختياري: دونه تُؤخذ الملاحظات من CHANGELOG).
  - صفحة الإصدار تُنشأ تلقائياً عند دفع الوسم.
  - أعد توليد الصور بـ `node marketing/tools/all.mjs`، حتى تطابق الصور التطبيق دائماً.
