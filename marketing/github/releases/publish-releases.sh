#!/usr/bin/env bash
# Creates or updates GitHub Releases from the vX.Y.Z.md files next to this script.
# NOTE: no longer needed — .github/workflows/release.yml publishes each tag automatically (and backfills with
# Actions → release → Run workflow → «all»). Kept as a manual fallback.
# Usage:  GH_TOKEN=<your token> bash marketing/github/releases/publish-releases.sh
# The token comes from the environment only. Needs "repo" scope (or Contents: read and write on this repository).
# Idempotent: a release that already exists for the tag is updated (PATCH); a tag that does not exist yet on
# GitHub is skipped (push the tag first, e.g. v1.6.0 after its release). The line starting with
# "**لقطة مقترحة" is a note for the owner and is not published.
set -euo pipefail

: "${GH_TOKEN:?Set GH_TOKEN to your GitHub token first (export GH_TOKEN=...)}"

REPO="Abdalrahman-Alhamod/fajr-men"
API="https://api.github.com/repos/${REPO}"
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
OUT="$(mktemp)"
trap 'rm -f "$OUT"' EXIT

# gh_call METHOD URL [JSON]  -> prints the HTTP status; the response body goes to $OUT
gh_call() {
  local args=(-sS -o "$OUT" -w '%{http_code}' -X "$1"
    -H "Authorization: Bearer ${GH_TOKEN}"
    -H "Accept: application/vnd.github+json"
    -H "X-GitHub-Api-Version: 2022-11-28")
  if [ $# -ge 3 ]; then args+=(-H "Content-Type: application/json" --data "$3"); fi
  curl "${args[@]}" "$2"
}

# Highest version last (v1.10.0 sorts after v1.9.0).
for file in $(find "$DIR" -maxdepth 1 -name 'v*.md' | sort -V); do
  tag="$(basename "$file" .md)"

  code=$(gh_call GET "${API}/git/ref/tags/${tag}")
  if [ "$code" != "200" ]; then
    echo "skip   ${tag}: tag not on GitHub yet (HTTP ${code})"
    continue
  fi

  title="$(head -n 1 "$file" | sed 's/^# *//')"
  payload="$(python3 -I - "$file" "$tag" "$title" <<'PY'
import json, sys
path, tag, title = sys.argv[1:4]
lines = open(path, encoding="utf-8").read().splitlines()[1:]
body = "\n".join(l for l in lines if not l.startswith("**لقطة مقترحة")).strip()
print(json.dumps({"tag_name": tag, "name": title, "body": body, "draft": False}))
PY
)"

  code=$(gh_call GET "${API}/releases/tags/${tag}")
  if [ "$code" = "200" ]; then
    id="$(python3 -I -c 'import json,sys; print(json.load(open(sys.argv[1]))["id"])' "$OUT")"
    code=$(gh_call PATCH "${API}/releases/${id}" "$payload")
    [ "$code" = "200" ] || { echo "FAILED updating ${tag} (HTTP ${code}):"; cat "$OUT"; exit 1; }
    echo "update ${tag}: ${title}"
  elif [ "$code" = "404" ]; then
    code=$(gh_call POST "${API}/releases" "$payload")
    [ "$code" = "201" ] || { echo "FAILED creating ${tag} (HTTP ${code}):"; cat "$OUT"; exit 1; }
    echo "create ${tag}: ${title}"
  else
    echo "FAILED looking up ${tag} (HTTP ${code}):"; cat "$OUT"; exit 1
  fi
done
echo "Done. Attach screenshots (suggested in each file) by editing a release in the web UI if wanted."
