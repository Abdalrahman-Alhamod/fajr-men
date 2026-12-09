// Attach to the headless Chromium a test script started, never to another browser running on the machine: the
// browser is launched with `--remote-debugging-port=0` (it picks a free port itself) and a fresh profile, and writes
// that port to DevToolsActivePort in the profile; the one page found there must be the about:blank it was started
// with. Used by every script that drives Chromium over the DevTools protocol.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** The launch flag that goes with devtoolsPage (instead of a fixed or random port). */
export const DEVTOOLS_PORT_FLAG = '--remote-debugging-port=0';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Wait for the browser started with DEVTOOLS_PORT_FLAG and `--user-data-dir=<profile>` and return its port and its
 * start page's WebSocket URL. Throws when the page found is not a lone about:blank (not this script's browser);
 * resolves null when nothing answered in time or `alive()` turned false (the process exited).
 * @param {string} profile @param {{tries?: number, alive?: () => boolean}} [o]
 * @returns {Promise<{port: number, wsUrl: string}|null>}
 */
export async function devtoolsPage(profile, { tries = 100, alive = () => true } = {}) {
  for (let i = 0; i < tries && alive(); i++) {
    let port = 0;
    try { port = Number(readFileSync(join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]) || 0; } catch {}
    if (port) {
      let pages = null;
      try { pages = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).filter((t) => t.type === 'page'); } catch {}
      if (pages?.length) {
        if (pages.length !== 1 || pages[0].url !== 'about:blank') {
          throw new Error(`port ${port} is not this script's fresh browser (pages: ${pages.map((p) => p.url).join(', ')})`);
        }
        return { port, wsUrl: pages[0].webSocketDebuggerUrl };
      }
    }
    await sleep(100);
  }
  return null;
}
