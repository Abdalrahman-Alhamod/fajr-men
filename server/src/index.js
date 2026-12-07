// Worker entry: HTTP requests go to the handler; the daily cron runs cleanup.
import { handle, cleanup } from './handler.js';

export default {
  /** @param {Request} request @param {any} env */
  fetch(request, env) {
    return handle(request, env);
  },
  /** @param {any} _event @param {any} env @param {{waitUntil(p: Promise<any>): void}} ctx */
  scheduled(_event, env, ctx) {
    ctx.waitUntil(cleanup(env));
  },
};
