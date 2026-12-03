// Dev tool: render-time budget check with a large synthetic data set (headless Chromium via CDP, no deps).
// Usage: node tests/perf/perf.mjs [baseUrl=http://127.0.0.1:8765/]
//   env CHROME_BIN (default chromium), RUNS (default 3), BUDGET_MS (default 300), CPU_THROTTLE (e.g. 4 to
//   emulate a mid-range phone; default 1). The data set is fixed by the dev seed: 1000 students × 365 days.
// Needs a static server for the repo on localhost/127.0.0.1: the data comes from the dev-only `?seed=perf` hook
// (js/app.js → js/dev-seed.js seedPerfData), which REPLACES the database of the fresh browser profile this
// script launches and never runs on other hosts.
//
// For every screen it navigates from a light page (#/install), then measures in the page:
//   ready   — hash change → the screen's content is in the DOM and one frame has been painted;
//   longest — the longest main-thread task while it rendered (PerformanceObserver 'longtask');
// and reports the median of RUNS runs. The cards preview builds its sheets in chunks (yields between them), so
// its first sheet is the "ready" mark and the full preview is reported separately as "complete".
// Exit code 1 (PERF:FAIL) when a median "ready" exceeds BUDGET_MS. Prints PERF:PASS otherwise.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const base = (process.argv[2] || 'http://127.0.0.1:8765/').replace(/\/?$/, '/');
const RUNS = Number(process.env.RUNS) || 3;
const BUDGET = Number(process.env.BUDGET_MS) || 300;
const CHROME = process.env.CHROME_BIN || 'chromium';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// [label, hash, ready expression, complete expression?]
const SCREENS = [
  ['students list', '#/students', `!!document.querySelector('#view .student-list li')`],
  ['student detail', '#/student/$ID', `!!document.querySelector('#view .cal-day')`],
  ['today', '#/today', `!!document.querySelector('#view .day-summary, #view .today-body .empty-state')`],
  ['honor — participants (month)', '#/honor?tab=participants', `!!document.querySelector('#view .board-body')`],
  ['honor — top (month)', '#/honor?tab=top', `!!document.querySelector('#view .board-body')`],
  ['reports', '#/reports', `!!document.querySelector('#view .report-table, #view .report-row')`],
  ['cards preview', '#/cards', `!!document.querySelector('#view .card-sheets .sheet-frame')`,
    `!!document.querySelector('#view .card-sheets .sheet-frame') && document.querySelector('#view .card-sheets').getAttribute('aria-busy') !== 'true'`],
];

const port = 9300 + Math.floor(Math.random() * 500);
const profile = mkdtempSync(join(tmpdir(), 'perf-'));
const chrome = spawn(CHROME, ['--headless=new', '--no-sandbox', '--disable-gpu', '--hide-scrollbars',
  `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });

async function targetWs() {
  for (let i = 0; i < 80; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
      const page = list.find((t) => t.type === 'page');
      if (page) return page.webSocketDebuggerUrl;
    } catch {}
    await sleep(100);
  }
  throw new Error(`${CHROME} did not start`);
}

const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };
let failed = false;
let THROTTLE = 1;
try {
  const ws = new WebSocket(await targetWs());
  await new Promise((r) => ws.addEventListener('open', r, { once: true }));
  let id = 0;
  const pending = new Map();
  const errors = [];
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails?.exception?.description || m.params.exceptionDetails?.text);
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const i = ++id;
    pending.set(i, (m) => (m.error ? reject(new Error(`${method}: ${m.error.message}`)) : resolve(m.result)));
    ws.send(JSON.stringify({ id: i, method, params }));
  });
  const evaluate = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
  const waitFor = async (expr, ms = 120000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) { if (await evaluate(expr).catch(() => false)) return true; await sleep(200); }
    return false;
  };
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  THROTTLE = Number(process.env.CPU_THROTTLE) || 1;
  if (THROTTLE > 1) await send('Emulation.setCPUThrottlingRate', { rate: THROTTLE });

  const t0 = Date.now();
  await send('Page.navigate', { url: `${base}?seed=perf#/install` });
  const seeded = await waitFor(`import('./js/data/repo.js').then((m) => m.listStudents()).then((s) => s.length === 1000).catch(() => false)`, 300000);
  if (!seeded) throw new Error('perf seed did not complete (is the server on localhost/127.0.0.1?)');
  const [students, records] = await evaluate(`Promise.all([import('./js/data/repo.js').then((m) => m.listStudents()), import('./js/data/repo.js').then((m) => m.listAttendance())]).then(([s, r]) => [s.length, r.length])`);
  const firstId = await evaluate(`import('./js/data/repo.js').then((m) => m.listStudents()).then((s) => s.sort((a, b) => a.registeredOn < b.registeredOn ? -1 : 1)[0].id)`);
  console.log(`seeded ${students} students, ${records} attendance records in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  await evaluate(`document.fonts.ready.then(() => true)`);

  const measure = (hash, ready, complete) => evaluate(`(async () => {
    location.hash = '#/install';
    for (let i = 0; i < 600 && !document.querySelector('#view .install-page'); i++) await new Promise((r) => setTimeout(r, 10));
    await new Promise((r) => setTimeout(r, 300));
    let longest = 0;
    const po = new PerformanceObserver((l) => { for (const e of l.getEntries()) longest = Math.max(longest, e.duration); });
    try { po.observe({ type: 'longtask' }); } catch {}
    const frame = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
    const t0 = performance.now();
    location.hash = ${JSON.stringify(hash)};
    let readyAt = -1, completeAt = -1;
    while (performance.now() - t0 < 120000) {
      await new Promise((r) => requestAnimationFrame(r));
      if (readyAt < 0 && (${ready})) { await frame(); readyAt = performance.now() - t0; }
      if (readyAt >= 0 && ${complete ? `(${complete})` : 'true'}) { await frame(); completeAt = performance.now() - t0; break; }
    }
    await new Promise((r) => setTimeout(r, 50));
    po.disconnect();
    return { ready: readyAt, complete: completeAt, longest };
  })()`);

  const rows = [];
  for (const [label, hashT, ready, complete] of SCREENS) {
    const hash = hashT.replace('$ID', firstId);
    const runs = [];
    for (let i = 0; i < RUNS; i++) runs.push(await measure(hash, ready, complete));
    const r = { label, ready: median(runs.map((x) => x.ready)), complete: median(runs.map((x) => x.complete)), longest: median(runs.map((x) => x.longest)) };
    const over = r.ready < 0 || r.ready > BUDGET;
    if (over) failed = true;
    rows.push(r);
    console.log(`${over ? 'OVER' : 'ok  '} ${label.padEnd(30)} ready ${r.ready.toFixed(0).padStart(5)} ms`
      + `${complete ? `  complete ${r.complete.toFixed(0).padStart(5)} ms` : ''}  longest task ${r.longest.toFixed(0).padStart(4)} ms`);
  }
  // Informational (not budgeted): the first screen after relaunching the app (the one full IndexedDB read of
  // the session already ran at boot for the backup reminder, ~1 s earlier), and the shareable honor-board PNG
  // with every participant of the month.
  await send('Page.reload', { ignoreCache: false });
  await sleep(500);
  await waitFor(`!!document.querySelector('#view .install-page')`);
  await sleep(1000);
  const cold = await measure('#/students', SCREENS[0][2]);
  console.log(`info ${'students list (after relaunch)'.padEnd(30)} ready ${cold.ready.toFixed(0).padStart(5)} ms  longest task ${cold.longest.toFixed(0).padStart(4)} ms`);
  const png = await evaluate(`(async () => {
    const [{ listStudents, listAttendance }, { participants }, { monthOf, monthRange, todayYmd }, { renderBoardPng }] = await Promise.all([
      import('./js/data/repo.js'), import('./js/core/honor.js'), import('./js/core/dates.js'), import('./js/ui/board-canvas.js')]);
    const [s, r] = await Promise.all([listStudents(), listAttendance()]);
    const list = participants(s, r, monthRange(monthOf(todayYmd(), 'hijri', 0), 0));
    const t0 = performance.now();
    const blob = await renderBoardPng({ kind: 'participants', title: 'لوحة الشرف', subtitle: 'المشاركون', period: ['—', '—'],
      mosqueName: 'مسجد', filterLabel: 'جميع الطلاب', summary: '', entries: list.map((student) => ({ student })) });
    return { ms: performance.now() - t0, n: list.length, kb: Math.round(blob.size / 1024) };
  })()`);
  console.log(`info ${'honor board PNG'.padEnd(30)} ${png.ms.toFixed(0).padStart(5)} ms  (${png.n} participants, ${png.kb} KB)`);
  if (errors.length) { failed = true; console.log('page errors:\n' + errors.join('\n')); }
  console.log(`(median of ${RUNS} runs, budget ${BUDGET} ms, desktop 1280×800, CPU ×${THROTTLE}, ${CHROME})`);
  ws.close();
} catch (err) {
  failed = true;
  console.error(err);
} finally {
  chrome.kill();
  await sleep(300);
  rmSync(profile, { recursive: true, force: true });
}
console.log(failed ? 'PERF:FAIL' : 'PERF:PASS');
process.exit(failed ? 1 : 0);
