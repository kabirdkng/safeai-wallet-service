import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase } from '../src/db.js';
import { createWallet } from '../src/wallet.js';
import { createApp } from '../src/app.js';
import { once } from 'node:events';
import { jsonRequest, createAccount } from './helpers.js';

test('balances, activity, and idempotency survive closing and reopening SQLite', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'safeai-wallet-persist-'));
  const dbPath = join(dir, 'wallet.sqlite');
  let db = openDatabase(dbPath);
  let server = createApp(createWallet(db));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  let baseUrl = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => {
    if (server?.listening) await new Promise(resolve => server.close(resolve));
    if (db?.isOpen) db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const from = await createAccount(baseUrl, 'Asha');
  const to = await createAccount(baseUrl, 'Dev');
  await jsonRequest(baseUrl, `/accounts/${from.id}/deposits`, { amountPaise: 999 }, { 'Idempotency-Key': 'durable-deposit' });
  const body = { fromAccountId: from.id, toAccountId: to.id, amountPaise: 321 };
  const original = await jsonRequest(baseUrl, '/transfers', body, { 'Idempotency-Key': 'durable-transfer' });

  await new Promise(resolve => server.close(resolve));
  db.close();
  db = openDatabase(dbPath);
  server = createApp(createWallet(db));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  assert.equal((await jsonRequest(baseUrl, `/accounts/${from.id}`)).body.balancePaise, 678);
  assert.equal((await jsonRequest(baseUrl, `/accounts/${to.id}`)).body.balancePaise, 321);
  const replay = await jsonRequest(baseUrl, '/transfers', body, { 'Idempotency-Key': 'durable-transfer' });
  assert.equal(replay.status, 200);
  assert.equal(replay.body.transfer.id, original.body.transfer.id);
  assert.equal(replay.body.replayed, true);
});
