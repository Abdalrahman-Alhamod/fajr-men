// Serialized hash router. Each navigation waits for the previous one (render + cleanup) to settle,
// so a view's cleanup (e.g. stopping the camera) always finishes before the next view renders.

import { takeCleanups, setLeaveGuard } from './ui/shell.js';

/**
 * createRouter({
 *   match(hash) -> {route, params} | null,
 *   load(route) -> Promise<module with render(root, params)>,
 *   root: HTMLElement,                 // view container
 *   fallbackHash: string,              // used (via replaceHash) when match() returns null
 *   getHash?, replaceHash?,            // injectable for tests
 *   beforeRender?(route, params),      // update chrome (nav, title)
 *   afterRender?(),                    // focus/scroll
 *   onError?(err, root),               // render an error state
 * }) -> { route(): Promise<void>, dispose(): Promise<void>, idle(): Promise<void> }
 */
export function createRouter({
  match, load, root, fallbackHash,
  getHash = () => location.hash,
  replaceHash = (hash) => history.replaceState(null, '', hash),
  beforeRender, afterRender, onError,
}) {
  let chain = Promise.resolve();
  let generation = 0;
  let cleanups = [];

  async function dispose() {
    const fns = cleanups;
    cleanups = [];
    for (const fn of fns.reverse()) {
      try { await fn(); } catch (err) { console.error('view cleanup failed', err); }
    }
  }

  async function run(gen) {
    if (gen !== generation) return; // superseded before it started
    await dispose();
    if (gen !== generation) return;
    takeCleanups(); // drop strays registered outside a render
    setLeaveGuard(null); // the previous view's unsaved-changes guard
    let result;
    try {
      let m = match(getHash());
      if (!m) {
        replaceHash(fallbackHash);
        m = match(fallbackHash);
      }
      beforeRender?.(m.route, m.params);
      const mod = await load(m.route);
      if (gen !== generation) return;
      const page = document.createElement('div');
      page.className = 'view-inner';
      root.replaceChildren(page);
      result = await mod.render(page, m.params);
    } catch (err) {
      console.error(err);
      if (gen === generation) {
        try { onError?.(err, root); } catch (e) { console.error(e); }
      }
    } finally {
      // Early registrations (onCleanup during render) are kept even when render throws or is superseded;
      // a superseded view is disposed by the next queued run.
      cleanups = takeCleanups();
      if (typeof result === 'function') cleanups.push(result);
    }
    if (gen === generation) {
      try { afterRender?.(); } catch (e) { console.error(e); }
    }
  }

  return {
    route() {
      const gen = ++generation;
      chain = chain.then(() => run(gen));
      return chain;
    },
    async dispose() {
      generation++;
      chain = chain.then(dispose);
      return chain;
    },
    idle: () => chain,
  };
}
