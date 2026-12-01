import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { openDatabase } from '../src/db.js';
import { createApp } from '../src/app.js';
import { createWallet } from '../src/wallet.js';

export async function startService() {
  const directory = mkdtempSync(join(tmpdir(), 'safeai-wallet-'));
  const dbPath = join(directory, 'wallet.sqlite');
  const db = openDatabase(dbPath);
  const server = createApp(createWallet(db));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  return {
    baseUrl,
    dbPath,
    async close() {
      await new Promise(resolve => server.close(resolve));
      db.close();
      rmSync(directory, { recursive: true, force: true });
    }
  };
}

export async function jsonRequest(baseUrl, path, body, headers = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: body === undefined ? headers : { 'content-type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const json = await response.json();
  return { status: response.status, headers: response.headers, body: json };
}

export async function createAccount(baseUrl, name) {
  const result = await jsonRequest(baseUrl, '/accounts', { name });
  if (result.status !== 201) throw new Error(`Could not create account: ${JSON.stringify(result.body)}`);
  return result.body;
}
