// «بوابة الأهل» (parent/) for the marketing shots and videos, with nothing sent to the internet:
//
// - liveLinks(b, root): the app shows the portal's public address (https://abdalrahman-alhamod.github.io/fajr-men/parent/)
//   instead of the local server's, in Settings «بوابة الأهل», and the card back's QR (1.10+) opens the public
//   mosque page (js/views/cards.js appSite() answered with the live site). The page gets js/core/parent.js
//   from `root` with the site in portalUrl() set to the live one (answered inside the browser; the app's own font
//   fitting then runs on the real link). With the group on the default sync server there is no `#s=`.
// - The default sync server (DEFAULT_SYNC_SERVER) is answered inside the browser: GET /v1/parent/<pid> gives the
//   snapshots registered with serve(), 404 for any other pid; GET /v1/devices a supervisor phone and a door phone (the
//   «الأجهزة» list); CORS preflights pass; every other request fails as offline.
// - KIDS_JS(names): runs in the app page; for each named demo student the card ids (cardParentIds of the card text,
//   exactly as the portal derives them) and the encrypted snapshot, built with the app's own js/core/parent.js.
// - SAVE_KIDS_JS(kids): runs in the portal page; saves those children as if their cards had been scanned.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export const LIVE_SITE = 'https://abdalrahman-alhamod.github.io/fajr-men/';
export const PORTAL_URL = LIVE_SITE + 'parent/';
const src = (root, file) => readFileSync(join(root, file), 'utf8');
/** The default sync server of the served checkout. */
export const defaultServer = (root) => /DEFAULT_SYNC_SERVER\s*=\s*'([^']+)'/.exec(src(root, 'js/core/sync-code.js'))[1];

/** js/core/parent.js of `root` with the live site in portalUrl(). Throws if the code it patches has moved. */
function patchedParentJs(root) {
  const code = src(root, 'js/core/parent.js');
  const from = "new URL('parent/', String(site).replace(/\\/*$/, '/'))";
  if (!code.includes(from)) throw new Error('js/core/parent.js: portalUrl() changed; update marketing/tools/lib/portal.mjs');
  return code.replace(from, `new URL('parent/', ${JSON.stringify(LIVE_SITE)})`);
}

/** js/views/cards.js of `root` with the live site in appSite() (the card back's mosque page QR). Null if it moved. */
function patchedCardsJs(root) {
  const code = src(root, 'js/views/cards.js');
  const from = "return new URL('.', location.href).href;";
  if (!code.includes(from)) return null; // before 1.10 (no mosque page): the card back keeps its own link
  return code.replace(from, `return ${JSON.stringify(LIVE_SITE)};`);
}

/**
 * Answer js/core/parent.js (live portal link) and the default sync server inside browser `b`. Call before the first
 * navigation. Returns { server, serve(kids) } (serve: the snapshots GET /v1/parent/<pid> returns from then on).
 */
export async function liveLinks(b, root) {
  const server = defaultServer(root);
  const bodies = new Map();
  await b.intercept([`${server}/*`], (url, method) => {
    if (method === 'OPTIONS') return { status: 204, body: '', headers: { 'Access-Control-Allow-Headers': 'authorization, content-type', 'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE' } };
    if (method !== 'GET') return null;
    const path = url.split(/[?#]/)[0];
    if (/\/v1\/devices$/.test(path)) return { status: 200, body: DEVICES() };
    const m = /\/v1\/parent\/([A-Za-z0-9_-]{22})$/.exec(path);
    if (!m) return null;
    return bodies.has(m[1]) ? { status: 200, body: bodies.get(m[1]) } : { status: 404, body: '{"error":"not_found"}' };
  });
  const js = patchedParentJs(root);
  await b.intercept(['*/js/core/parent.js'], () => ({ status: 200, body: js, type: 'text/javascript' }));
  // The card back's QR opens the mosque page on the public site (the QR in a guide's picture works when scanned).
  const cards = patchedCardsJs(root);
  if (cards) await b.intercept(['*/js/views/cards.js'], () => ({ status: 200, body: cards, type: 'text/javascript' }));
  return { server, serve: (kids) => { for (const k of kids) bodies.set(k.pid, k.body); } };
}

/** The fake group's devices (Settings «الأجهزة»): this supervisor phone and a door phone. */
const DEVICES = () => {
  const now = Date.now();
  return JSON.stringify({ devices: [
    { id: 'demo-main', name: 'جوال المشرف', role: 'main', joinedAt: now - 40 * 86400000, lastSeen: now, me: true },
    { id: 'demo-scanner', name: 'جوال الباب', role: 'scanner', joinedAt: now - 30 * 86400000, lastSeen: now - 3600000, me: false },
  ] });
};

/** The sync state of a fake group on `server` (no request ever reaches it). Runs in the app page. */
export const SYNC_STATE_JS = (role, server) => `import('/js/data/repo.js').then((m) => m.setSyncState({
  server: ${JSON.stringify(server)}, group: 'demo-group', deviceId: 'demo-${role}', token: 'demo', role: ${JSON.stringify(role)},
  deviceName: ${JSON.stringify(role === 'scanner' ? 'جوال الباب' : 'جوال المشرف')}, dataKey: new Uint8Array(32).fill(7),
  lastSeq: 0, lastPushAt: null, lastPullAt: null, lastError: null, sessionPulledAfter: 0 })).then(() => true)`;

/** [{id, name, pid, pkey, body}] of the named demo students (in that order; unknown names are left out). App page. */
export const KIDS_JS = (names) => `(async () => {
  const [repo, P, { todayYmd }] = await Promise.all([import('/js/data/repo.js'), import('/js/core/parent.js'), import('/js/core/dates.js')]);
  const [students, records, settings] = await Promise.all([repo.listStudents(), repo.listAttendance(), repo.getSettings()]);
  const ctx = P.makeSnapshotContext({ students, records, settings, today: todayYmd() });
  const out = [];
  for (const name of ${JSON.stringify(names)}) {
    const student = students.find((s) => s.name === name || s.id === name);
    if (!student) continue;
    const { pid, pkey } = await P.cardParentIds(student.id, student.name);
    const snap = P.buildSnapshot({ student }, ctx);
    const data = await P.encryptSnapshot(pkey, snap);
    out.push({ id: student.id, name: student.name, pid, pkey, body: JSON.stringify({ data, updatedAt: snap.at || Date.now() }) });
  }
  return out;
})()`;

/** Save `kids` in the portal (same origin as the app), as scanned a few minutes ago, oldest first. Portal page. */
export const SAVE_KIDS_JS = (kids, server) => `(() => {
  const list = ${JSON.stringify(kids.map((k) => ({ id: k.id, name: k.name, server, pid: k.pid, pkey: k.pkey })))};
  localStorage.setItem('fajr-portal:children', JSON.stringify(list.map((k, i) => ({ ...k, addedAt: Date.now() - (list.length - i) * 60000 }))));
  return true;
})()`;
