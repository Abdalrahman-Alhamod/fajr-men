#!/usr/bin/env bash
# Browser unit tests (tests/browser/*.btest.js) in headless Chromium. Prints RESULT:PASS / RESULT:FAIL.
# env CHROME_BIN: browser binary (default chromium; e.g. google-chrome on GitHub Actions).
cd "$(dirname "$0")/.." || exit 1
PORT=8123
python3 tests/serve.py $PORT &
SERVER=$!
trap 'kill $SERVER 2>/dev/null' EXIT
# Wait until the server answers (fail fast if it died, e.g. the port is taken).
READY=0
for _ in $(seq 1 50); do
  kill -0 $SERVER 2>/dev/null || break
  if python3 -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:$PORT/tests/browser/runner.html', timeout=1)" 2>/dev/null; then READY=1; break; fi
  sleep 0.1
done
if [ $READY != 1 ] || ! kill -0 $SERVER 2>/dev/null; then echo "test server did not start on port $PORT"; echo RESULT:FAIL; exit 1; fi
OUT=$("${CHROME_BIN:-chromium}" --headless=new --disable-gpu --no-sandbox --timeout=180000 --dump-dom "http://127.0.0.1:$PORT/tests/browser/runner.html" 2>/dev/null)
echo "$OUT" | sed -n '/<pre id="out">/,/<\/pre>/p'
if echo "$OUT" | grep -q 'RESULT:PASS'; then echo RESULT:PASS; exit 0; fi
echo RESULT:FAIL; exit 1
