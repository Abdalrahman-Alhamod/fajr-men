#!/usr/bin/env bash
# Applies the GitHub repository presentation settings (About, topics, Discussions, labels).
# Usage:  GH_TOKEN=<your token> bash marketing/github/apply.sh
# The token is read from the environment only (never stored in this file). It needs "repo"
# scope (classic) or, for a fine-grained token, Administration + Issues: read and write on this repository.
#
# NOT done here (do these in the web UI, see about.md):
#   - Social preview image upload (Settings > General > Social preview)
#   - Discussions categories and the welcome post (Discussions tab)
#   - Private vulnerability reporting (Settings > Code security)
set -euo pipefail

: "${GH_TOKEN:?Set GH_TOKEN to your GitHub token first (export GH_TOKEN=...)}"

REPO="Abdalrahman-Alhamod/fajr-men"
API="https://api.github.com/repos/${REPO}"
HOMEPAGE="https://abdalrahman-alhamod.github.io/fajr-men/about/"
DESCRIPTION='Rijal al-Fajr: a free offline PWA for Fajr prayer attendance with QR cards, honor boards, WhatsApp reports, encrypted sync and a parent portal. رجال الفجر — تطبيق مجاني لتسجيل حضور الشباب لصلاة الفجر بمسح بطاقات QR، مع لوحات شرف وتقارير واتساب وبوابة للأهل، يعمل دون إنترنت.'
TOPICS='["pwa","offline-first","arabic","rtl","mosque","islamic","attendance","qr-code","hijri-calendar","indexeddb","end-to-end-encryption","cloudflare-workers","whatsapp","vanilla-js"]'

# name|color|description
LABELS=(
  "good first issue|7057ff|مناسبة للمساهم الجديد / Good for newcomers"
  "help wanted|008672|نرحّب بمساعدتكم / Extra attention is needed"
  "documentation|0075ca|الأدلة والتوثيق / Guides and docs"
  "mosque-feedback|1f6f5c|ملاحظة من مسجد يستخدم التطبيق / Feedback from a mosque"
  "sync|1d76db|المزامنة والخادم / Sync and server"
  "parent-portal|6a4c93|بوابة الأهل / Parent portal"
  "accessibility|fbca04|إتاحة الوصول / Accessibility"
  "print-cards|c5def5|طباعة البطاقات / Card printing"
  "arabic-copy|f9d0c4|صياغة النصوص العربية / Arabic wording"
  "ios|bfd4f2|خاص بآيفون / iPhone-specific"
  "android|a4d06b|خاص بأندرويد / Android-specific"
)

# call METHOD URL JSON  -> prints the HTTP status; the body goes to $BODY
BODY="$(mktemp)"
trap 'rm -f "$BODY"' EXIT
call() {
  curl -sS -o "$BODY" -w '%{http_code}' -X "$1" \
    -H "Authorization: Bearer ${GH_TOKEN}" \
    -H "Accept: application/vnd.github+json" \
    -H "X-GitHub-Api-Version: 2022-11-28" \
    -H "Content-Type: application/json" \
    "$2" --data "$3"
}

json_str() { python3 -c 'import json,sys; print(json.dumps(sys.argv[1]))' "$1"; }

echo "==> Repository: ${REPO}"

echo "==> Setting description, homepage and enabling Discussions"
code=$(call PATCH "${API}" "{\"description\":$(json_str "$DESCRIPTION"),\"homepage\":$(json_str "$HOMEPAGE"),\"has_discussions\":true}")
[ "$code" = "200" ] || { echo "FAILED ($code):"; cat "$BODY"; exit 1; }
echo "    ok"

echo "==> Setting topics"
code=$(call PUT "${API}/topics" "{\"names\":${TOPICS}}")
[ "$code" = "200" ] || { echo "FAILED ($code):"; cat "$BODY"; exit 1; }
echo "    ok"

echo "==> Creating labels (existing ones are left as they are)"
for entry in "${LABELS[@]}"; do
  IFS='|' read -r name color desc <<<"$entry"
  payload="{\"name\":$(json_str "$name"),\"color\":\"${color}\",\"description\":$(json_str "$desc")}"
  code=$(call POST "${API}/labels" "$payload")
  case "$code" in
    201) echo "    created: ${name}" ;;
    422) echo "    exists:  ${name}" ;;
    *) echo "FAILED ($code) for ${name}:"; cat "$BODY"; exit 1 ;;
  esac
done

echo "==> Done. Still to do in the web UI: social preview image, Discussions categories + welcome post,"
echo "    private vulnerability reporting (see marketing/github/about.md)."
