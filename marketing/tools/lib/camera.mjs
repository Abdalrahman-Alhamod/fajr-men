// A fake camera feed for the scan screen: the app's own QR cards (rendered in the page by js/ui/card-export.js)
// sliding into view over a dim background, encoded as a .y4m file for Chromium's
// --use-file-for-fake-video-capture. The app decodes those QR codes itself, so the scans on screen are real
// (nothing in the app is patched). No people: a plain card on a soft background.
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const CAM = 640; // square frame; the scan stage shows it with object-fit: cover

/** Students not yet present today (demo data), in list order. Runs in the app page. */
export const ABSENT_TODAY_JS = (n) => `(async () => {
  const [{ listStudents, listAttendance }, { todayYmd }] = await Promise.all([import('/js/data/repo.js'), import('/js/core/dates.js')]);
  const t = todayYmd();
  const present = new Set((await listAttendance()).filter((r) => r.date === t && !r.deleted).map((r) => r.studentId));
  return (await listStudents()).filter((s) => !present.has(s.id) && s.registeredOn <= t).slice(0, ${n}).map((s) => ({ id: s.id, name: s.name }));
})()`;

/** The app's share card PNG of a student (base64). Runs in the app page. */
export const CARD_PNG_JS = (id, mosqueName) => `(async () => {
  const [{ getStudent }, { renderStudentCard }] = await Promise.all([import('/js/data/repo.js'), import('/js/ui/card-export.js')]);
  const blob = await renderStudentCard(await getStudent(${JSON.stringify(id)}), { mosqueName: ${JSON.stringify(mosqueName)}, width: 520, photo: false });
  const u = new Uint8Array(await blob.arrayBuffer()); let s = '';
  for (let k = 0; k < u.length; k += 0x8000) s += String.fromCharCode(...u.subarray(k, k + 0x8000));
  return btoa(s);
})()`;

function run(cmd, args) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`${cmd} failed: ${(r.stderr || '').slice(-2000)}`);
}

/**
 * Build the .y4m: `cards` (PNG paths) appear one after another. Timeline per card: `gap` s empty, slide in
 * (0.35 s), hold `hold` s, slide out (0.35 s). Returns { file, duration, times: [seconds the card is centred] }.
 */
export function buildCameraFeed(dir, cards, { gap = 1.0, hold = 2.2, lead = 1.2, tail = 1.5, fps = 15 } = {}) {
  const bg = join(dir, 'cam-bg.png');
  // Dim, warm room light: two soft glows on navy, blurred, with a little grain so it reads as a camera image.
  run('magick', ['-size', `${CAM}x${CAM}`, 'xc:#0a1424',
    '(', '-size', `${CAM}x${CAM}`, 'radial-gradient:#5a4a5c-none', '-geometry', '+120-180', ')', '-compose', 'screen', '-composite',
    '(', '-size', `${CAM * 0.7}x${CAM * 0.7}`, 'radial-gradient:#6b4a33-none', '-geometry', '-160+300', ')', '-compose', 'screen', '-composite',
    '-blur', '0x18', '-attenuate', '0.25', '+noise', 'Gaussian', bg]);
  const slide = 0.35;
  const H = 470; // card height in the frame (the QR then fills the scan frame like a real card held up)
  const inputs = ['-loop', '1', '-framerate', String(fps), '-i', bg];
  let filter = '[0:v]format=rgba[b0];';
  let t = lead;
  const times = [];
  cards.forEach((png, i) => {
    inputs.push('-loop', '1', '-framerate', String(fps), '-i', png);
    const a = t, b = a + slide, c = b + hold, d = c + slide;
    times.push((b + c) / 2);
    const ang = [-0.05, 0.04, -0.025][i % 3];
    filter += `[${i + 1}:v]scale=-1:${H},format=rgba,rotate=${ang}:c=none:ow=rotw(${ang}):oh=roth(${ang})[c${i}];`;
    const yIn = `(H-h)/2-25`; const yOff = `H+20`;
    const y = `if(lt(t,${b}),${yOff}+(${yIn}-(${yOff}))*(t-${a})/${slide},if(lt(t,${c}),${yIn}+4*sin(t*3),${yIn}+(${yOff}-(${yIn}))*(t-${c})/${slide}))`;
    filter += `[b${i}][c${i}]overlay=x='(W-w)/2+6*sin(t*2)':y='${y}':enable='between(t,${a},${d})'[b${i + 1}];`;
    t = d + gap;
  });
  const duration = t - gap + tail;
  filter += `[b${cards.length}]format=yuv420p[out]`;
  const file = join(dir, 'camera.y4m');
  run('ffmpeg', ['-y', '-loglevel', 'error', ...inputs, '-filter_complex', filter, '-map', '[out]', '-t', duration.toFixed(2), '-r', String(fps), '-f', 'yuv4mpegpipe', file]);
  return { file, duration, times };
}

export function writeB64(file, b64) { writeFileSync(file, Buffer.from(b64, 'base64')); return file; }
