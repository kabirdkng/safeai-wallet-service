import test from 'node:test';
import assert from 'node:assert/strict';
import { startService, jsonRequest, createAccount } from './helpers.js';

test('e2e transfer moves paise atomically and preserves total funds', async t => {
  const service = await startService();
  t.after(() => service.close());
  const from = await createAccount(service.baseUrl, 'Asha');
  const to = await createAccount(service.baseUrl, 'Dev');
  assert.equal((await jsonRequest(service.baseUrl, `/accounts/${from.id}/deposits`, { amountPaise: 50000 })).status, 201);

  const transfer = await jsonRequest(service.baseUrl, '/transfers', {
    fromAccountId: from.id, toAccountId: to.id, amountPaise: 12500
  });
  assert.equal(transfer.status, 201);
  assert.equal(transfer.body.transfer.amountPaise, 12500);
  assert.equal(transfer.body.from.balancePaise, 37500);
  assert.equal(transfer.body.to.balancePaise, 12500);
  assert.equal((await jsonRequest(service.baseUrl, `/accounts/${from.id}`)).body.balancePaise, 37500);
  assert.equal((await jsonRequest(service.baseUrl, `/accounts/${to.id}`)).body.balancePaise, 12500);
  assert.equal(37500 + 12500, 50000);
});

test('e2e refused transfer returns 422 and changes no balances', async t => {
  const service = await startService();
  t.after(() => service.close());
  const from = await createAccount(service.baseUrl, 'Asha');
  const to = await createAccount(service.baseUrl, 'Dev');
  await jsonRequest(service.baseUrl, `/accounts/${from.id}/deposits`, { amountPaise: 1000 });

  const result = await jsonRequest(service.baseUrl, '/transfers', {
    fromAccountId: from.id, toAccountId: to.id, amountPaise: 1001
  });
  assert.equal(result.status, 422);
  assert.equal(result.body.error.code, 'INSUFFICIENT_FUNDS');
  assert.equal((await jsonRequest(service.baseUrl, `/accounts/${from.id}`)).body.balancePaise, 1000);
  assert.equal((await jsonRequest(service.baseUrl, `/accounts/${to.id}`)).body.balancePaise, 0);
});

test('parallel overspend permits only the affordable transfer', async t => {
  const service = await startService();
  t.after(() => service.close());
  const from = await createAccount(service.baseUrl, 'Asha');
  const destinations = await Promise.all(Array.from({ length: 8 }, (_, i) => createAccount(service.baseUrl, `D${i}`)));
  await jsonRequest(service.baseUrl, `/accounts/${from.id}/deposits`, { amountPaise: 100 });
  const responses = await Promise.all(destinations.map(to => jsonRequest(service.baseUrl, '/transfers', {
    fromAccountId: from.id, toAccountId: to.id, amountPaise: 30
  })));
  assert.equal(responses.filter(r => r.status === 201).length, 3);
  assert.equal(responses.filter(r => r.status === 422).length, 5);
  const source = await jsonRequest(service.baseUrl, `/accounts/${from.id}`);
  const balances = await Promise.all(destinations.map(to => jsonRequest(service.baseUrl, `/accounts/${to.id}`)));
  assert.equal(source.body.balancePaise, 10);
  assert.equal(balances.reduce((sum, result) => sum + result.body.balancePaise, 0), 90);
  assert.equal(source.body.balancePaise + balances.reduce((sum, result) => sum + result.body.balancePaise, 0), 100);
});

test('same idempotency key replays once and conflicting request is rejected', async t => {
  const service = await startService();
  t.after(() => service.close());
  const from = await createAccount(service.baseUrl, 'Asha');
  const to = await createAccount(service.baseUrl, 'Dev');
  await jsonRequest(service.baseUrl, `/accounts/${from.id}/deposits`, { amountPaise: 500 }, { 'Idempotency-Key': 'deposit-1' });
  const body = { fromAccountId: from.id, toAccountId: to.id, amountPaise: 200 };
  const first = await jsonRequest(service.baseUrl, '/transfers', body, { 'Idempotency-Key': 'transfer-1' });
  const replay = await jsonRequest(service.baseUrl, '/transfers', body, { 'Idempotency-Key': 'transfer-1' });
  assert.equal(first.status, 201);
  assert.equal(replay.status, 200);
  assert.equal(replay.body.replayed, true);
  assert.equal(replay.body.transfer.id, first.body.transfer.id);
  const conflict = await jsonRequest(service.baseUrl, '/transfers', { ...body, amountPaise: 201 }, { 'Idempotency-Key': 'transfer-1' });
  assert.equal(conflict.status, 409);
  assert.equal((await jsonRequest(service.baseUrl, `/accounts/${from.id}`)).body.balancePaise, 300);
});

test('failed transfer does not consume its idempotency key', async t => {
  const service = await startService();
  t.after(() => service.close());
  const from = await createAccount(service.baseUrl, 'Asha');
  const to = await createAccount(service.baseUrl, 'Dev');
  const body = { fromAccountId: from.id, toAccountId: to.id, amountPaise: 10 };
  const failed = await jsonRequest(service.baseUrl, '/transfers', body, { 'Idempotency-Key': 'retry-me' });
  assert.equal(failed.status, 422);
  await jsonRequest(service.baseUrl, `/accounts/${from.id}/deposits`, { amountPaise: 10 });
  const retry = await jsonRequest(service.baseUrl, '/transfers', body, { 'Idempotency-Key': 'retry-me' });
  assert.equal(retry.status, 201);
});
