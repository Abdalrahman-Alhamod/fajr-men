// Local sync server for browser and end-to-end tests: the Worker handler behind node:http, with an in-memory
// D1 stand-in. Usage: node tests/server/dev-server.mjs <port>
// Env: SECRET (default random), POW_BITS (default 12), RATE_CREATE_PER_DAY, RATE_JOIN_PER_HOUR.
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { createD1, hasSqlite } from './d1-shim.js';
import { handle } from '../../server/src/handler.js';

if (!hasSqlite) {
  console.error('SYNC-DEV needs node:sqlite without a flag (Node 22.13+).');
  process.exit(1);
}

const port = Number(process.argv[2] || 8787);
const DB = createD1();
await DB.exec(readFileSync(new URL('../../server/schema.sql', import.meta.url), 'utf8'));

const env = {
  DB,
  SECRET: process.env.SECRET || randomBytes(32).toString('hex'),
  POW_BITS: process.env.POW_BITS || '12',
  RATE_CREATE_PER_DAY: process.env.RATE_CREATE_PER_DAY,
  RATE_JOIN_PER_HOUR: process.env.RATE_JOIN_PER_HOUR,
  PARENT_GET_PER_MINUTE: process.env.PARENT_GET_PER_MINUTE,
};

const server = createServer(async (req, res) => {
  try {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) {
      if (typeof v === 'string') headers.set(k, v);
      else if (Array.isArray(v)) headers.set(k, v.join(', '));
    }
    headers.set('CF-Connecting-IP', req.socket.remoteAddress || 'unknown');
    const hasBody = req.method !== 'GET' && req.method !== 'HEAD' && chunks.length > 0;
    const request = new Request(`http://localhost:${port}${req.url}`, {
      method: req.method,
      headers,
      body: hasBody ? Buffer.concat(chunks) : undefined,
    });
    const response = await handle(request, env);
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch {
    res.writeHead(500, {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    });
    res.end('{"error":"server"}');
  }
});

server.listen(port, '127.0.0.1', () => console.log(`SYNC-DEV listening on ${port}`));
