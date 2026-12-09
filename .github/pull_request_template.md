## ما الذي تغيّر؟ / What changed?

<!-- لماذا؟ ولقطات قبل/بعد للواجهة (دون بيانات حقيقية) / Why? Before/after screenshots for UI changes (no real data) -->

## قائمة التحقق / Checklist (see CONTRIBUTING.md)

- [ ] `npm test` ينجح / passes
- [ ] `bash tests/run-browser.sh` ينتج `RESULT:PASS` / prints `RESULT:PASS`
- [ ] تغييرات الواجهة: `node tests/e2e/verify-ui.mjs` ← `VERIFY:PASS`، وجرّبت الفاتح والداكن / UI changes: `VERIFY:PASS`, light and dark checked
- [ ] كل ملف جديد أُضيف إلى `ASSETS` في `sw.js` / every new file is in `ASSETS` in `sw.js`
- [ ] إن كان إصداراً: رُفع الرقم في `sw.js` و`js/version.js` و`package.json` معاً، ونُقل `[Unreleased]` في `CHANGELOG.md` / for a release: version bumped in `sw.js`, `js/version.js` and `package.json`, `CHANGELOG.md` updated
- [ ] النصوص الظاهرة بالعربية والأرقام عربية (`toArabicDigits`) / user-facing text is Arabic, digits via `toArabicDigits`
- [ ] دليل المستخدم والتوثيق محدّثان للتغيير الظاهر / user guide and docs updated for visible changes
- [ ] لا بيانات شخصية (أسماء طلاب، أرقام هواتف، نسخ احتياطية، صور أطفال) في الشيفرة أو اللقطات أو الوصف / no personal data (student names, phone numbers, backups, photos of children) in code, screenshots or description
