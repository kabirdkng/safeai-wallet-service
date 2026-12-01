import test from 'node:test';
import assert from 'node:assert/strict';
import { startService, jsonRequest, createAccount } from './helpers.js';

test('validates amounts, account ids, methods, and routes with the error envelope', async t => {
  const service = await startService();
  t.after(() => service.close());
  const account = await createAccount(service.baseUrl, 'Asha');
  for (const amountPaise of [0, -1, 1.5, '100', null, 1e20]) {
    const result = await jsonRequest(service.baseUrl, `/accounts/${account.id}/deposits`, { amountPaise });
    assert.equal(result.status, 400);
    assert.equal(result.body.error.code, 'INVALID_AMOUNT');
  }
  const missing = await jsonRequest(service.baseUrl, '/accounts/not-a-real-id');
  assert.equal(missing.status, 404);
  const method = await fetch(`${service.baseUrl}/health`, { method: 'POST' });
  assert.equal(method.status, 405);
  assert.equal(method.headers.get('allow'), 'GET');
  const route = await jsonRequest(service.baseUrl, '/unknown');
  assert.equal(route.status, 404);
  assert.equal(route.body.error.code, 'NOT_FOUND');
  assert.equal('stack' in route.body, false);
});

test('rejects self-transfers and returns account activity', async t => {
  const service = await startService();
  t.after(() => service.close());
  const account = await createAccount(service.baseUrl, 'Asha');
  const self = await jsonRequest(service.baseUrl, '/transfers', {
    fromAccountId: account.id, toAccountId: account.id, amountPaise: 1
  });
  assert.equal(self.status, 400);
  assert.equal(self.body.error.code, 'SAME_ACCOUNT');
  await jsonRequest(service.baseUrl, `/accounts/${account.id}/deposits`, { amountPaise: 51 });
  const activity = await jsonRequest(service.baseUrl, `/accounts/${account.id}/transactions`);
  assert.equal(activity.status, 200);
  assert.equal(activity.body.length, 1);
  assert.equal(activity.body[0].amountPaise, 51);
});
