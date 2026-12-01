import { createServer } from 'node:http';
import { ApiError, fail } from './errors.js';
import { parseIdempotencyKey } from './wallet.js';

const MAX_BODY = 64 * 1024;

async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) fail(413, 'PAYLOAD_TOO_LARGE', 'Request body exceeds 64 KiB');
    chunks.push(chunk);
  }
  if (!size) return {};
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!value || typeof value !== 'object' || Array.isArray(value)) fail(400, 'INVALID_BODY', 'Body must be a JSON object');
    return value;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    fail(400, 'INVALID_JSON', 'Request body must be valid JSON');
  }
}

function send(res, status, body, headers = {}) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers });
  res.end(JSON.stringify(body));
}

export function createApp(wallet) {
  return createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      const path = url.pathname;
      if (path === '/health') {
        if (req.method !== 'GET') fail(405, 'METHOD_NOT_ALLOWED', 'Method not allowed', { Allow: 'GET' });
        send(res, 200, { status: 'ok' }); return;
      }
      if (path === '/accounts') {
        if (req.method !== 'POST') fail(405, 'METHOD_NOT_ALLOWED', 'Method not allowed', { Allow: 'POST' });
        send(res, 201, wallet.createAccount(await readJson(req))); return;
      }
      const accountMatch = path.match(/^\/accounts\/([^/]+)$/);
      if (accountMatch) {
        if (req.method !== 'GET') fail(405, 'METHOD_NOT_ALLOWED', 'Method not allowed', { Allow: 'GET' });
        send(res, 200, wallet.getAccount(decodeURIComponent(accountMatch[1]))); return;
      }
      const depositMatch = path.match(/^\/accounts\/([^/]+)\/deposits$/);
      if (depositMatch) {
        if (req.method !== 'POST') fail(405, 'METHOD_NOT_ALLOWED', 'Method not allowed', { Allow: 'POST' });
        const input = await readJson(req);
        const key = parseIdempotencyKey(req.headers['idempotency-key'], input.idempotencyKey);
        delete input.idempotencyKey;
        const result = wallet.deposit(decodeURIComponent(depositMatch[1]), input, key);
        send(res, result.status, result.body); return;
      }
      if (path === '/transfers') {
        if (req.method !== 'POST') fail(405, 'METHOD_NOT_ALLOWED', 'Method not allowed', { Allow: 'POST' });
        const input = await readJson(req);
        const key = parseIdempotencyKey(req.headers['idempotency-key'], input.idempotencyKey);
        delete input.idempotencyKey;
        const result = wallet.transfer(input, key);
        send(res, result.status, result.body); return;
      }
      const activityMatch = path.match(/^\/accounts\/([^/]+)\/transactions$/);
      if (activityMatch) {
        if (req.method !== 'GET') fail(405, 'METHOD_NOT_ALLOWED', 'Method not allowed', { Allow: 'GET' });
        send(res, 200, wallet.transactions(decodeURIComponent(activityMatch[1]))); return;
      }
      fail(404, 'NOT_FOUND', 'Route not found');
    } catch (error) {
      if (res.headersSent) { res.destroy(); return; }
      if (error instanceof ApiError) {
        send(res, error.status, { error: { code: error.code, message: error.message } }, error.headers); return;
      }
      if (error?.code === 'SQLITE_BUSY') {
        send(res, 503, { error: { code: 'DATABASE_BUSY', message: 'Database is busy; retry the request' } }); return;
      }
      send(res, 500, { error: { code: 'INTERNAL_ERROR', message: 'An unexpected error occurred' } });
    }
  });
}
