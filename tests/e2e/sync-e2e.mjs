// End-to-end check of multi-device sync: two phones (two independent headless Chromium profiles) against one
// static copy of the app and one local sync server (tests/server/dev-server.mjs, started here).
// Usage: node tests/e2e/sync-e2e.mjs [baseUrl=http://127.0.0.1:8765/] [outDir]
//   env SYNC_PORT (the dev sync server's port; default: a free one), CHROME_BIN (default chromium), OUT_DIR.
// Needs a static server for the repo (e.g. python3 -m http.server 8765 --bind 127.0.0.1).
//
// The scenario (each step is a check):
//  1. phone A (demo data) creates the group through «إنشاء مزامنة للمسجد» and sees the recovery code;
//  2. A opens «إضافة جهاز»; the invite QR is read from a screenshot (vendored jsQR in node: it proves the QR works)
//     and phone B joins through «إدخال الرمز يدوياً» (no camera headless) and receives A's students;
//  3. both go offline (CDP Network.emulateNetworkConditions); both scan the same student (A first), B scans another
//     one; both add «عمر خالد». Scans go through the scan view's own entry point (handleScanText, the function the
//     camera decoder calls) with the student's card text, since headless Chromium has no camera;
//  4. both go back online and press «مزامنة الآن»;
//  5. both today views list the same names with A's earlier arrival time; both students lists show «طالبان بالاسم
//     نفسه»; B's review says «بانتظار قرار الجهاز الرئيسي»; A presses «دمج» and after a sync both lists hold one
//     «عمر خالد»; A removes B, B's next sync shows the removed notice and B's data stays; the share on A with a
//     change waiting shows «لم تكتمل المزامنة».
//  6. (before B is removed) A opens «إضافة جهاز», picks «ماسح — تسجيل الحضور فقط», and phone C joins with that QR as a
//     «ماسح»; C's scan reaches A and B; C has no «تعديل» on the student page, and the edit form shows «هذا الجهاز
//     للمسح فقط — اطلب من المشرف إجراء التعديل»; A presses «جعله مشرفاً» in the device list, and after a sync C
//     opens the edit form and its rename reaches A.
//  7. A's runs published the parent snapshots (every supervisor's device publishes, «رئيسي» and «مشرف»; a «ماسح» does
//     not): phone B opens the parent portal (parent/#s=<server>), taps «إضافة ابن», picks a photo of one child's card
//     QR (the card text `FAJR1|<id>|<name>`, rendered on A as printed; headless has no real camera) and sees the name
//     and the month's attendance.
// Prints PASS/FAIL per check and SYNC-E2E:PASS / SYNC-E2E:FAIL at the end.
import { spawn } from 'node:child_process';
import { writeFileSync, mkdtempSync, rmSync, mkdirSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodePng, decodeQr } from './qr-tools.mjs';
import { devtoolsPage, DEVTOOLS_PORT_FLAG } from '../devtools.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const base = (process.argv[2] || process.env.BASE || 'http://127.0.0.1:8765/').replace(/\/?$/, '/');
const outDir = process.argv[3] || process.env.OUT_DIR || mkdtempSync(join(tmpdir(), 'sync-e2e-'));
mkdirSync(outDir, { recursive: true });
const CHROME = process.env.CHROME_BIN || 'chromium';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** Resolves once the open dialog's entry animation is over (or after 5 s). */
const modalSettled = (b) => b.waitFor(`!!document.querySelector('.modal') && document.getAnimations()
  .filter((a) => a.effect?.target?.closest?.('.modal-overlay')).every((a) => a.playState === 'finished')`, 5000);
const T0 = Date.now();

let failed = 0;
function check(name, ok, detail = '') {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`);
  return !!ok;
}

function freePort() {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
  });
}

// ---------------------------------------------------------------- the sync server ---------------------------
async function startSyncServer() {
  // SYNC_SERVER=https://… runs the same flow against a deployed server instead (the test group is deleted at the end).
  if (process.env.SYNC_SERVER) return { url: process.env.SYNC_SERVER.replace(/\/$/, ''), stop: () => {} };
  const port = Number(process.env.SYNC_PORT) || await freePort();
  const proc = spawn(process.execPath, [join(ROOT, 'tests', 'server', 'dev-server.mjs'), String(port)], {
    stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, POW_BITS: process.env.POW_BITS || '8' },
  });
  const ready = await new Promise((resolve) => {
    let out = '';
    const t = setTimeout(() => resolve(false), 10000);
    proc.stdout.on('data', (d) => { out += d; if (out.includes('SYNC-DEV listening')) { clearTimeout(t); resolve(true); } });
    proc.once('exit', () => { clearTimeout(t); resolve(false); });
  });
  if (!ready) { proc.kill(); throw new Error('the dev sync server did not start'); }
  process.once('exit', () => proc.kill()); // never left running, whatever ends this script
  return { url: `http://127.0.0.1:${port}`, stop: () => proc.kill() };
}

// ---------------------------------------------------------------- browser (as in verify-ui.mjs) --------------
async function launch(label) {
  const profile = mkdtempSync(join(tmpdir(), `sync-e2e-${label}-`));
  const proc = spawn(CHROME, ['--headless=new', '--no-sandbox', '--disable-gpu', '--hide-scrollbars',
    '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required',
    DEVTOOLS_PORT_FLAG, `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
  let spawnError = null;
  proc.on('error', (e) => { spawnError = e; }); // e.g. no such browser: reported below, not an uncaught event
  process.once('exit', () => proc.kill());
  // Its own port (DevToolsActivePort in its fresh profile) and its own about:blank page: never a stray browser.
  const wsUrl = (await devtoolsPage(profile, { tries: 100, alive: () => !spawnError }))?.wsUrl;
  if (!wsUrl) {
    proc.kill();
    try { rmSync(profile, { recursive: true, force: true }); } catch {}
    throw new Error(`${CHROME} did not start${spawnError ? `: ${spawnError.message}` : ''}`);
  }
  const ws = new WebSocket(wsUrl);
  await new Promise((r) => ws.addEventListener('open', r, { once: true }));
  let id = 0;
  const pending = new Map();
  const errors = [];
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails?.exception?.description || m.params.exceptionDetails?.text);
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(m.params.args.map((a) => a.value ?? a.description).join(' '));
  });
  const send = (method, params = {}) => Promise.race([
    new Promise((resolve, reject) => {
      const i = ++id;
      pending.set(i, (m) => (m.error ? reject(new Error(`${method}: ${m.error.message}`)) : resolve(m.result)));
      ws.send(JSON.stringify({ id: i, method, params }));
    }),
    sleep(60000).then(() => { throw new Error(`CDP timeout: ${method}`); }),
  ]);
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Network.enable');
  // Scale 2: the invite QR is read from a screenshot.
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });

  const b = {
    label, send, errors,
    async evaluate(expression) {
      const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
      return r.result.value;
    },
    async waitFor(expression, ms = 10000) {
      const t0 = Date.now();
      while (Date.now() - t0 < ms) {
        if (await b.evaluate(expression).catch(() => false)) return true;
        await sleep(100);
      }
      return false;
    },
    async goto(url) {
      await send('Page.navigate', { url });
      await b.waitFor(`document.readyState === 'complete'`);
      await b.settled();
    },
    async hash(hash) {
      await b.evaluate(`location.hash = ${JSON.stringify(hash)}; true`);
      await sleep(100);
      await b.settled();
    },
    async settled(extra = 400) {
      await b.waitFor(`!!document.querySelector('#nav-items .nav-item') && !document.querySelector('#view .boot')
        && document.querySelector('#view').children.length > 0 && !document.querySelector('#view [aria-busy="true"]')`);
      await sleep(extra);
    },
    /** A real tap in the element's centre (fails when another element covers it). */
    async click(selector) {
      if (!await b.waitFor(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); return !!el && !el.disabled; })()`, 10000)) {
        throw new Error(`${label}: no enabled element ${selector}`);
      }
      const rect = await b.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)});
        el.scrollIntoView({ block: 'center', inline: 'center' }); const r = el.getBoundingClientRect();
        const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return { x: r.left + r.width / 2, y: r.top + r.height / 2, hit: !!t && (t === el || el.contains(t)), by: t ? (t.className || t.tagName) + '' : null }; })()`);
      if (!rect.hit) throw new Error(`${label}: ${selector} is covered by ${rect.by}`);
      for (const type of ['mousePressed', 'mouseReleased']) {
        await send('Input.dispatchMouseEvent', { type, x: rect.x, y: rect.y, button: 'left', clickCount: 1 });
      }
      await sleep(200);
    },
    /** Focus a field and type into it (real input events). */
    async type(selector, text) {
      if (!await b.waitFor(`!!document.querySelector(${JSON.stringify(selector)})`, 10000)) throw new Error(`${label}: no field ${selector}`);
      await b.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); el.focus(); el.select?.(); return true; })()`);
      await send('Input.insertText', { text });
      await sleep(100);
    },
    async key(key) {
      for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode: key === 'Escape' ? 27 : 0 });
      await sleep(300);
    },
    async offline(on) {
      await send('Network.emulateNetworkConditions', { offline: on, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
      await b.waitFor(`navigator.onLine === ${!on}`, 5000);
    },
    async screenshot(file) {
      const r = await send('Page.captureScreenshot', { format: 'png' });
      const buf = Buffer.from(r.data, 'base64');
      if (file) writeFileSync(join(outDir, file), buf);
      return buf;
    },
    async close() {
      try { ws.close(); } catch {}
      proc.kill();
      await sleep(250);
      try { rmSync(profile, { recursive: true, force: true }); } catch {} // a profile still locked is left to the OS
    },
  };
  return b;
}

// ---------------------------------------------------------------- app helpers -------------------------------
const REPO = `import('/js/data/repo.js')`;
const SYNC = `import('/js/data/sync.js')`;
const idle = (b) => b.evaluate(`${SYNC}.then((m) => m.syncIdle()).then(() => true)`);
const syncState = (b) => b.evaluate(`${REPO}.then((m) => m.getSyncState()).then((s) => s && { role: s.role, name: s.deviceName })`);
const pendingCount = (b) => b.evaluate(`${REPO}.then((m) => m.listOutbox()).then((o) => o.length)`);
const liveStudents = (b) => b.evaluate(`${REPO}.then((m) => m.listStudents()).then((s) => s.map((x) => ({ id: x.id, name: x.name })))`);
const todayRecords = (b) => b.evaluate(`Promise.all([${REPO}, import('/js/core/dates.js')]).then(async ([m, d]) => {
  const day = d.todayYmd(); return (await m.listAttendance()).filter((r) => r.date === day).map((r) => ({ studentId: r.studentId, time: r.time })); })`);

/** Tap «مزامنة الآن» in the sync tab and wait for the run (and any follow-up) to end. */
async function syncNowButton(b) {
  await b.hash('#/settings?tab=sync');
  await b.waitFor(`!!document.querySelector('[data-sync-panel] [data-act="sync-now"]')`, 5000);
  await idle(b);
  await b.click('[data-sync-panel] [data-act="sync-now"]');
  await sleep(300);
  await idle(b);
  await sleep(300);
}

/** Scan a student's card on the scan view, through the scan entry point the camera decoder calls. */
async function scan(b, student, atMs) {
  await b.hash('#/scan');
  return b.evaluate(`Promise.all([import('/js/views/scan.js'), import('/js/core/qr-payload.js')]).then(([v, q]) =>
    v.handleScanText(q.encodeStudentQr(${JSON.stringify(student)}), ${atMs}))`);
}

async function addStudent(b, name) {
  await b.hash('#/students/new');
  await b.type('#view form input[type="text"]', name);
  await b.click('#view form button[type="submit"]');
  return b.waitFor(`/^#\\/student\\//.test(location.hash)`, 5000);
}

/** Read the invite QR on screen from a screenshot (scale 2), as a phone camera would. */
async function readInviteQr(b, file) {
  const shot = await b.screenshot(file);
  const rect = await b.evaluate(`(() => { const r = document.querySelector('.modal [data-invite-qr]').getBoundingClientRect();
    return { x: r.left * 2 - 20, y: r.top * 2 - 20, w: r.width * 2 + 40, h: r.height * 2 + 40 }; })()`);
  return decodeQr(decodePng(shot), rect)?.data || '';
}

/** Join a group through «إدخال الرمز يدوياً» with the code read from the QR. */
async function joinWithCode(b, code, name) {
  await b.goto(`${base}#/settings?tab=sync`);
  await b.click('[data-sync-panel] [data-act="sync-paste"]');
  await b.type('.modal [data-sync-paste]', code);
  await b.click('.modal [data-action="next"]');
  await b.type('.modal [data-sync-name]', name);
  await b.click('.modal [data-action="join"]');
}

/** The device-list row of the device named `name` on a main (its data-device id). */
async function deviceRow(b, name) {
  const find = `[...document.querySelectorAll('[data-sync-devices] [data-device]')]
    .find((li) => li.querySelector('.list-title')?.textContent.includes(${JSON.stringify(name)}))?.dataset.device || ''`;
  await b.waitFor(find, 10000);
  return b.evaluate(find);
}

const todayNames = (b) => b.evaluate(`[...document.querySelectorAll('#view .present-tile .tile-name')].map((e) => e.textContent.trim()).sort()`);
const listCount = (b, name) => b.evaluate(`[...document.querySelectorAll('#view .list-title')].filter((e) => e.textContent.trim() === ${JSON.stringify(name)}).length`);
const dupNotice = (b) => b.evaluate(`document.querySelector('#view [data-duplicates]')?.textContent.trim() || ''`);

// ---------------------------------------------------------------- the scenario ------------------------------
async function main() {
  let server = null, A = null, B = null, C = null;
  try {
    server = await startSyncServer();
    A = await launch('a');
    B = await launch('b');
    C = await launch('c');
    // ---- 1. A creates the group ----
    await A.goto(`${base}?seed=1#/settings?tab=sync`);
    const seeded = (await liveStudents(A)).length;
    check('A: demo data seeded', seeded === 25, `${seeded} students`);
    await A.click('[data-sync-panel] .sync-advanced summary');
    await A.type('[data-sync-panel] [data-sync-server]', server.url);
    await A.click('[data-sync-panel] [data-act="sync-create"]');
    await A.type('.modal [data-sync-name]', 'جوال أ');
    await A.click('.modal [data-action="create"]');
    const sheet = await A.waitFor(`(document.querySelector('.modal [data-recovery-text]')?.textContent.trim().length || 0) > 20`, 30000);
    await A.waitFor(`!!document.querySelector('.modal [data-sync-progress].is-done')`, 30000);
    await A.screenshot('01-a-recovery.png');
    const recoveryQr = sheet && await A.evaluate(`!!document.querySelector('.modal .sync-recovery .sync-qr svg')`);
    check('1. A creates the group and sees the recovery code', sheet && recoveryQr);
    await A.click('.modal [data-action="saved"]');
    const aMain = await A.waitFor(`document.querySelector('[data-sync-panel]')?.dataset.state === 'main'`, 10000);
    await idle(A);
    check('1. A is the main device, its data sent', aMain && await pendingCount(A) === 0, JSON.stringify(await syncState(A)));

    // ---- 2. A adds a device, B joins by pasting the code read from the QR ----
    await A.click('[data-sync-panel] [data-act="sync-invite"]');
    await A.waitFor(`!!document.querySelector('.modal [data-invite-role]')`, 10000);
    await modalSettled(A); // a click during the entry animation lands where the radio was a frame ago
    await A.click('.modal [data-invite-role] input[value="member"]');
    await A.waitFor(`!!document.querySelector('.modal [data-invite-qr] svg')`, 10000);
    await sleep(300);
    const invite = await readInviteQr(A, '02-a-invite.png');
    check('2. the invite QR decodes', invite.length > 20);
    await A.key('Escape');

    await joinWithCode(B, invite, 'جوال ب');
    const bMember = await B.waitFor(`document.querySelector('[data-sync-panel]')?.dataset.state === 'member'`, 30000);
    await B.waitFor(`!document.querySelector('.modal')`, 10000);
    await idle(B);
    await B.screenshot('03-b-joined.png');
    const bStudents = (await liveStudents(B)).length;
    check('2. B joins through «إدخال الرمز يدوياً» and receives the students', bMember && bStudents === 25, `member=${bMember}, ${bStudents} students`);

    // Two students not yet present today.
    const present = new Set((await todayRecords(A)).map((r) => r.studentId));
    const free = (await liveStudents(A)).filter((s) => !present.has(s.id));
    const [X, Y, Z] = free;
    if (!Z) throw new Error('not enough students absent today in the demo data');

    // ---- 3. offline: scans and the same new student on both ----
    // The scans' times: A first (earlier), then B; all on today's date.
    const now = Date.now();
    const midnight = new Date(now).setHours(0, 0, 0, 0);
    if (now - midnight < 6 * 60_000) await sleep(6 * 60_000 - (now - midnight) + 1000);
    const t = Date.now();
    const tA = t - 5 * 60_000, tB = t - 3 * 60_000, tY = t - 2 * 60_000;
    await A.offline(true);
    await B.offline(true);
    const off = [];
    for (const b of [A, B]) {
      off.push({ onLine: await b.evaluate('navigator.onLine'), run: (await b.evaluate(`${SYNC}.then((m) => m.syncNow())`))?.error });
    }
    check('3. both phones are offline (navigator.onLine false, a sync run reports offline)',
      off.every((o) => o.onLine === false && o.run === 'offline'), JSON.stringify(off));
    const sA = await scan(A, X, tA);
    const sB = await scan(B, X, tB);
    const sY = await scan(B, Y, tY);
    check('3. offline: both scan the same student, B another one', sA === 'added' && sB === 'added' && sY === 'added', `${sA}, ${sB}, ${sY}`);
    const timeA = (await todayRecords(A)).find((r) => r.studentId === X.id)?.time;
    const timeB = (await todayRecords(B)).find((r) => r.studentId === X.id)?.time;
    const addedA = await addStudent(A, 'عمر خالد');
    const addedB = await addStudent(B, 'عمر خالد');
    check('3. offline: both add «عمر خالد»', addedA && addedB);
    const pend = [await pendingCount(A), await pendingCount(B)];
    check('3. offline: the changes wait on both phones', pend[0] > 0 && pend[1] > 0, `pending ${pend}`);

    // ---- 4. online, «مزامنة الآن» on both ----
    await A.offline(false);
    await B.offline(false);
    await syncNowButton(A);
    await syncNowButton(B);
    await syncNowButton(A);
    const st = [await A.evaluate(`${SYNC}.then((m) => m.syncStatus())`), await B.evaluate(`${SYNC}.then((m) => m.syncStatus())`)];
    check('4. online: «مزامنة الآن» on both ends without error and nothing waiting',
      st.every((s) => s.state === 'idle' && !s.error && s.pending === 0), JSON.stringify(st));

    // ---- 5. the outcome ----
    await A.hash('#/today');
    await B.hash('#/today');
    const [nA, nB] = [await todayNames(A), await todayNames(B)];
    await A.screenshot('04-a-today.png');
    await B.screenshot('05-b-today.png');
    check('5. both today views list the same names', nA.length > 0 && JSON.stringify(nA) === JSON.stringify(nB)
      && nA.includes(X.name) && nA.includes(Y.name), `A=${nA.length} B=${nB.length}`);
    const [xA, xB] = [(await todayRecords(A)).find((r) => r.studentId === X.id)?.time, (await todayRecords(B)).find((r) => r.studentId === X.id)?.time];
    const tileTime = (b) => b.evaluate(`[...document.querySelectorAll('#view .present-tile')].find((e) => e.querySelector('.tile-name')?.textContent.trim() === ${JSON.stringify(X.name)})?.querySelector('.tile-time')?.textContent.trim() || ''`);
    const [ttA, ttB] = [await tileTime(A), await tileTime(B)];
    check('5. the arrival time is A\'s earlier one on both', timeA && timeA !== timeB && xA === timeA && xB === timeA && ttA && ttA === ttB,
      `A scanned ${timeA}, B ${timeB}; now A=${xA} B=${xB}; shown ${ttA} / ${ttB}`);

    await A.hash('#/students');
    await B.hash('#/students');
    const [dA, dB] = [await dupNotice(A), await dupNotice(B)];
    check('5. both students lists show «طالبان بالاسم نفسه»', dA.includes('طالبان بالاسم نفسه') && dB.includes('طالبان بالاسم نفسه'), `A="${dA}" B="${dB}"`);
    await B.click('#view [data-action="resolve-duplicates"]');
    await B.waitFor(`!!document.querySelector('.modal .dup-pair')`, 5000);
    const waiting = await B.evaluate(`document.querySelector('.modal')?.textContent.includes('بانتظار قرار الجهاز الرئيسي') && !document.querySelector('.modal [data-action="merge"]')`);
    await B.screenshot('06-b-waiting.png');
    check('5. B shows «بانتظار قرار الجهاز الرئيسي» (no «دمج»)', waiting);
    await B.key('Escape');

    await A.click('#view [data-action="resolve-duplicates"]');
    await A.click('.modal [data-action="merge"]');
    await A.waitFor(`!document.querySelector('.modal')`, 5000);
    await syncNowButton(A);
    await syncNowButton(B);
    await A.hash('#/students');
    await B.hash('#/students');
    const [oA, oB] = [await listCount(A, 'عمر خالد'), await listCount(B, 'عمر خالد')];
    const [ndA, ndB] = [await dupNotice(A), await dupNotice(B)];
    await B.screenshot('07-b-after-merge.png');
    check('5. A presses «دمج»: after a sync both lists hold one «عمر خالد»', oA === 1 && oB === 1 && !ndA && !ndB, `A=${oA} B=${oB}`);

    // ---- 6. phone C joins as «ماسح» ----
    await A.hash('#/settings?tab=sync');
    await A.click('[data-sync-panel] [data-act="sync-invite"]');
    await A.waitFor(`!!document.querySelector('.modal [data-invite-role]')`, 10000);
    await modalSettled(A); // a click during the entry animation lands where the radio was a frame ago
    await A.click('.modal [data-invite-role] input[value="member"]');
    await A.waitFor(`!!document.querySelector('.modal [data-invite-qr] svg') && !!document.querySelector('.modal [data-invite-role] input[value="member"]:checked')`, 10000);
    await sleep(300);
    const memberCode = await readInviteQr(A, '10-a-invite-member.png');
    await A.click('.modal [data-invite-role] input[value="scanner"]');
    await A.waitFor(`(() => { const q = document.querySelector('.modal [data-invite-qr]'); return !!q && !q.hidden && !!q.querySelector('svg'); })()`, 10000);
    await sleep(300);
    const scannerCode = await readInviteQr(A, '11-a-invite-scanner.png');
    check('6. A picks «ماسح — تسجيل الحضور فقط»: a new invite QR', scannerCode.length > 20 && scannerCode !== memberCode);
    await A.key('Escape');

    await joinWithCode(C, scannerCode, 'جوال ج');
    const cScanner = await C.waitFor(`document.querySelector('[data-sync-panel]')?.dataset.state === 'scanner'`, 30000);
    await C.waitFor(`!document.querySelector('.modal')`, 10000);
    await idle(C);
    await C.screenshot('12-c-joined-scanner.png');
    const cStudents = (await liveStudents(C)).length;
    check('6. C joins as «ماسح» and receives the students', cScanner && cStudents === 26 && (await syncState(C))?.role === 'scanner',
      `scanner=${cScanner}, ${cStudents} students`);

    // C's scan reaches A and B.
    const presentNow = new Set((await todayRecords(A)).map((r) => r.studentId));
    const W = (await liveStudents(C)).find((s) => !presentNow.has(s.id) && s.id !== Z.id);
    if (!W) throw new Error('no student left absent today for C to scan');
    const sW = await scan(C, W, Date.now());
    await syncNowButton(C);
    const cLeft = await pendingCount(C);
    await syncNowButton(A);
    await syncNowButton(B);
    const wSeen = [await todayRecords(A), await todayRecords(B)].map((recs) => recs.some((r) => r.studentId === W.id));
    check('6. C\'s scan reaches A and B', sW === 'added' && cLeft === 0 && wSeen.every(Boolean), `scan=${sW}, pending ${cLeft}, seen ${wSeen}`);

    // C cannot edit a student.
    await C.hash(`#/student/${encodeURIComponent(W.id)}`);
    const noEdit = await C.evaluate(`!document.querySelector('#view a[href$="/edit"]') && !!document.querySelector('#view .action-grid')`);
    await C.screenshot('13-c-student.png');
    await C.hash(`#/student/${encodeURIComponent(W.id)}/edit`);
    const notice = await C.evaluate(`!document.querySelector('#view form') && (document.querySelector('#view [data-scanner-only]')?.textContent || '')
      .includes('هذا الجهاز للمسح فقط — اطلب من المشرف إجراء التعديل')`);
    await C.screenshot('14-c-edit-notice.png');
    check('6. C has no «تعديل», and the edit form shows the scanner notice', noEdit && notice, `noEdit=${noEdit} notice=${notice}`);

    // A turns C back into «مشرف»; C edits again. (A is on the sync tab already: a fresh visit reloads its device list.)
    await A.hash('#/today');
    await A.hash('#/settings?tab=sync');
    await A.waitFor(`document.querySelectorAll('[data-sync-devices] [data-device]').length === 3`, 10000);
    const cId = await deviceRow(A, 'جوال ج');
    const cBadge = await A.evaluate(`document.querySelector('[data-sync-devices] [data-device="${cId}"] [data-role]')?.dataset.role || ''`);
    await A.screenshot('15-a-devices.png');
    await A.click(`[data-sync-devices] [data-device="${cId}"] [data-act="make-member"]`);
    await A.click('.modal [data-action="confirm"]');
    const cMember = await A.waitFor(`document.querySelector('[data-sync-devices] [data-device="${cId}"] [data-role]')?.dataset.role === 'member'`, 10000);
    check('6. A\'s device list shows C as «ماسح» and «جعله مشرفاً» makes it «مشرف»', cId && cBadge === 'scanner' && cMember, `badge ${cBadge} → member=${cMember}`);
    await syncNowButton(C);
    const cRole = (await syncState(C))?.role;
    await C.hash(`#/student/${encodeURIComponent(W.id)}/edit`);
    const formBack = await C.waitFor(`!!document.querySelector('#view form input[type="text"]') && !document.querySelector('#view [data-scanner-only]')`, 5000);
    const renamed = `${W.name} الثاني`;
    if (formBack) {
      await C.type('#view form input[type="text"]', renamed);
      await C.click('#view form button[type="submit"]');
      await C.waitFor(`location.hash === ${JSON.stringify(`#/student/${encodeURIComponent(W.id)}`)}`, 5000);
    }
    await syncNowButton(C);
    await syncNowButton(A);
    const onA = (await liveStudents(A)).find((s) => s.id === W.id)?.name;
    await C.screenshot('16-c-member-edited.png');
    check('6. after a sync C is «مشرف»: it opens the edit form and its rename reaches A', cRole === 'member' && formBack && onA === renamed,
      `role ${cRole}, form=${formBack}, A has «${onA}»`);

    // A removes B; B's next sync shows the removed status, its data stays.
    await A.hash('#/settings?tab=sync');
    await A.waitFor(`document.querySelectorAll('[data-sync-devices] [data-device]').length === 3`, 10000);
    const bId = await deviceRow(A, 'جوال ب');
    await A.click(`[data-sync-devices] [data-device="${bId}"] [data-act="remove"]`);
    await A.click('.modal [data-action="confirm"]');
    await A.waitFor(`!document.querySelector('.modal') && document.querySelectorAll('[data-sync-devices] [data-device]').length === 2`, 10000);
    const before = { s: (await liveStudents(B)).length, a: (await todayRecords(B)).length };
    await syncNowButton(B);
    const removed = await B.waitFor(`document.querySelector('[data-sync-panel]')?.dataset.state === 'off' && !!document.querySelector('[data-sync-removed]')`, 10000);
    const after = { s: (await liveStudents(B)).length, a: (await todayRecords(B)).length };
    await B.screenshot('08-b-removed.png');
    check('5. A removes B: B shows «أُزيل هذا الجهاز…» and keeps its data', removed && await syncState(B) === null
      && after.s === before.s && after.s === 26 && after.a === before.a && after.a > 0, `${JSON.stringify(before)} → ${JSON.stringify(after)}`);

    // The share on A with a change waiting.
    await A.offline(true);
    const sZ = await scan(A, Z, Date.now());
    await A.hash('#/today');
    const waitingA = await pendingCount(A);
    await A.click('#view .share-btn');
    const asked = await A.waitFor(`!!document.querySelector('.modal [data-presend]') && document.querySelector('.modal .modal-title')?.textContent.includes('لم تكتمل المزامنة')`, 5000);
    await A.screenshot('09-a-presend.png');
    check('5. A\'s share with a change waiting shows «لم تكتمل المزامنة»', sZ === 'added' && waitingA > 0 && asked, `pending ${waitingA}`);
    await A.key('Escape');
    await A.offline(false);

    // ---- 7. the parent portal: A's sync published the snapshots; B (a plain browser tab now) adds one child by its card ----
    await A.evaluate(`import('/js/data/parent-publish.js').then((m) => m.publishIdle())`);
    const kid = await A.evaluate(`Promise.all([${REPO}, import('/js/core/qr-payload.js'), import('/js/ui/qr.js')]).then(async ([r, q, ui]) => {
      const st = await r.getSyncState();
      const recs = await r.listAttendance();
      const s = (await r.listStudents()).find((x) => recs.some((y) => y.studentId === x.id));
      // the card QR as printed, photographed: a PNG of the code on a white card
      const img = new Image();
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(ui.qrSvg(q.encodeStudentQr(s), 6));
      await img.decode();
      const c = document.createElement('canvas'); c.width = 900; c.height = 700;
      const x = c.getContext('2d'); x.fillStyle = '#9aa0a6'; x.fillRect(0, 0, 900, 700);
      x.fillStyle = '#fff'; x.fillRect(120, 140, 640, 420); x.drawImage(img, 160, 180, 340, 340);
      return { name: s.name, server: st.server, png: c.toDataURL('image/png').split(',')[1] };
    })`);
    const photo = join(outDir, '10-card-photo.png');
    writeFileSync(photo, Buffer.from(kid.png, 'base64'));
    await B.send('Page.navigate', { url: `${base}parent/#s=${encodeURIComponent(kid.server)}` });
    const home = await B.waitFor(`document.getElementById('app')?.dataset.state === 'empty'`, 15000);
    await B.click('[data-act="add"]');
    const addScreen = await B.waitFor(`!!document.querySelector('[data-photo-input]') && !!document.querySelector('.scan-stage.is-live, [data-camera-error]')`, 10000);
    await B.screenshot('10-b-portal-add.png');
    const { root } = await B.send('DOM.getDocument', { depth: 0 });
    const { nodeId } = await B.send('DOM.querySelector', { nodeId: root.nodeId, selector: '[data-photo-input]' });
    await B.send('DOM.setFileInputFiles', { nodeId, files: [photo] });
    const shown = await B.waitFor(`document.getElementById('app').dataset.state === 'snapshot' && document.querySelector('.pp-name')?.textContent === ${JSON.stringify(kid.name)}`, 20000);
    const cells = await B.evaluate(`document.querySelectorAll('.pp-cal .cal-day.is-present, .pp-cal .cal-day.is-absent').length`);
    await B.screenshot('11-b-portal-child.png');
    const saved = await B.evaluate(`JSON.parse(localStorage.getItem('fajr-portal:children') || '[]').map((c) => [c.name, c.server])`);
    check('7. A publishes after its sync; the portal adds the child from a photo of the card and shows the attendance',
      home && addScreen && shown && cells > 0 && saved.length === 1 && saved[0][1] === kid.server,
      `${kid.name}: ${cells} days with a session; saved ${JSON.stringify(saved)}`);

    for (const b of [A, B, C]) {
      const errs = b.errors.filter((e) => !/net::ERR_|Failed to fetch|NetworkError/.test(e || ''));
      check(`${b.label.toUpperCase()}: no page errors`, !errs.length, errs.slice(0, 3).join(' | '));
    }
  } catch (err) {
    check('scenario ran to the end', false, err?.stack || String(err));
  } finally {
    for (const b of [A, B, C]) { try { await b?.close(); } catch {} }
    try { server?.stop(); } catch {}
  }
  console.log(`screenshots in ${outDir}; ${((Date.now() - T0) / 1000).toFixed(1)} s`);
  console.log(failed ? `SYNC-E2E:FAIL (${failed})` : 'SYNC-E2E:PASS');
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.log(`FAIL scenario setup — ${err?.stack || err}`);
  console.log('SYNC-E2E:FAIL');
  process.exit(1);
});
