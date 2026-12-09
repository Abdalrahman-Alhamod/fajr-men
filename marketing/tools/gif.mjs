// The scan demo GIF: three real scans on the scan screen (demo data), recorded with the CDP screencast.
//
//   node marketing/tools/gif.mjs [--base http://127.0.0.1:8790/] [--root <checkout>] [--cdp-port 9790] [--width 360] [--fps 12] [--clock 05:41|real] [--date auto|real|YYYY-MM-DD]
//
// Three demo students not yet present today get their app-rendered cards in front of a fake camera
// (lib/camera.mjs); the app decodes them itself (green banner, counter, «آخر المسجَّلين»). Frames → ffmpeg
// (palettegen/paletteuse) → marketing/assets/gif/scan-demo.gif (8–12 s, ≤ 5 MB; the script reports the size).
// Starts a static server on --base when nothing answers there (stopped afterwards), Chromium on --cdp-port.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { options, ensureServer, launch, fakeClock, demoDay, sleep, injectCss, CLEAN_CSS, MKT } from './lib/browser.mjs';
import { ABSENT_TODAY_JS, CARD_PNG_JS, buildCameraFeed, writeB64 } from './lib/camera.mjs';

const opt = options();
const WIDTH = Number(opt.args.width || 360);
const FPS = Number(opt.args.fps || 12);
const OUT = join(MKT, 'assets', 'gif');
mkdirSync(OUT, { recursive: true });
const TMP = mkdtempSync(join(tmpdir(), 'fajr-gif-'));
const DEMO = { mosqueName: 'مسجد النور', lastBackupAt: Date.now() };

async function demoApp(flags = []) {
  const b = await launch({ chrome: opt.chrome, port: opt.cdpPort, flags });
  await fakeClock(b, opt.clock, demoDay(opt.date));
  await b.viewport(390, 844, { dark: true, scale: 1 });
  await b.goto(opt.base + '?seed=1#/today');
  await b.settled();
  await b.evaluate(`import('/js/data/repo.js').then((m) => m.saveSettings(${JSON.stringify(DEMO)})).then(() => true)`);
  await b.send('Page.reload', {});
  await b.waitFor(`document.readyState === 'complete'`, 30000);
  await b.settled();
  await injectCss(b, CLEAN_CSS);
  return b;
}

const server = await ensureServer(opt.base, opt.root);
try {
  // 1) three cards (deterministic demo data: the same students in the next profile)
  const cards = [];
  let b = await demoApp();
  try {
    const absent = await b.evaluate(ABSENT_TODAY_JS(3));
    if (absent.length < 3) throw new Error('fewer than 3 demo students are absent today');
    for (const s of absent) cards.push(writeB64(join(TMP, `card-${s.id}.png`), await b.evaluate(CARD_PNG_JS(s.id, DEMO.mosqueName))));
  } finally { await b.close(); }
  const feed = buildCameraFeed(TMP, cards, { lead: 0.9, hold: 1.9, gap: 0.6, tail: 1.4 });

  // 2) record the scan screen while the cards pass
  b = await demoApp([`--use-file-for-fake-video-capture=${feed.file}`]);
  const frames = [];
  try {
    b.on((m) => {
      if (m.method !== 'Page.screencastFrame') return;
      frames.push({ t: m.params.metadata.timestamp, data: m.params.data });
      b.send('Page.screencastFrameAck', { sessionId: m.params.sessionId }).catch(() => {});
    });
    await b.evaluate(`location.hash = '#/scan'; true`);
    await b.waitFor(`!!document.querySelector('.scan-stage.is-live')`, 15000);
    await injectCss(b, CLEAN_CSS);
    await b.send('Page.startScreencast', { format: 'png', everyNthFrame: 1 });
    await sleep((feed.duration - 0.2) * 1000);
    await b.send('Page.stopScreencast');
    const scans = await b.evaluate(`document.querySelector('[data-scan-count]')?.textContent`);
    console.log(`recorded ${frames.length} frames; counter now ${scans}`);
  } finally { await b.close(); }
  if (frames.length < 10) throw new Error('too few frames recorded');

  // 3) frames → concat list with real durations → GIF
  const list = [];
  frames.forEach((f, i) => {
    const file = join(TMP, `f${String(i).padStart(4, '0')}.png`);
    writeFileSync(file, Buffer.from(f.data, 'base64'));
    const dur = i + 1 < frames.length ? frames[i + 1].t - f.t : 0.5;
    list.push(`file '${file}'`, `duration ${Math.max(0.001, dur).toFixed(3)}`);
  });
  list.push(`file '${join(TMP, `f${String(frames.length - 1).padStart(4, '0')}.png`)}'`);
  writeFileSync(join(TMP, 'list.txt'), list.join('\n'));
  const gif = join(OUT, 'scan-demo.gif');
  const vf = `fps=${FPS},scale=${WIDTH}:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle`;
  const r = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', join(TMP, 'list.txt'), '-t', '12', '-vf', vf, '-loop', '0', gif], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error('ffmpeg: ' + r.stderr);
  const size = statSync(gif).size;
  const dur = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', gif], { encoding: 'utf8' }).stdout.trim();
  console.log(`✓ ${gif}: ${(size / 1048576).toFixed(2)} MB, ${Number(dur).toFixed(1)} s, ${WIDTH} px wide`);
  if (size > 5 * 1048576) console.log('! larger than 5 MB: try --fps 10 or --width 320');
} finally {
  server.stop();
  rmSync(TMP, { recursive: true, force: true });
}
