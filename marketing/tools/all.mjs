// Regenerate every marketing image in one go: screenshots → mockups → social images → scan GIF.
//
//   node marketing/tools/all.mjs [--base http://127.0.0.1:8790/] [--root <checkout>] [--cdp-port 9790] [--clock 05:41] [--sync]
//
// Arguments are passed on to each step (see the header of each script). One static server is started for the
// whole run when nothing answers at --base, and stopped at the end.
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { options, ensureServer, MKT } from './lib/browser.mjs';

const opt = options();
const pass = process.argv.slice(2).filter((a, i, all) => a !== '--only' && all[i - 1] !== '--only' && !a.startsWith('--only='));
const server = await ensureServer(opt.base, opt.root);
let failed = 0;
try {
  for (const step of ['shots', 'mockups', 'social', 'gif']) {
    console.log(`\n=== ${step} ===`);
    const r = spawnSync(process.execPath, [join(MKT, 'tools', `${step}.mjs`), ...pass], { stdio: 'inherit' });
    if (r.status !== 0) { failed++; console.log(`${step} failed (exit ${r.status})`); }
  }
} finally { server.stop(); }
process.exit(failed ? 1 : 0);
