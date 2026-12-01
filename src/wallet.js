import { createHash, randomUUID } from 'node:crypto';
import { ApiError, fail } from './errors.js';

export const MAX_AMOUNT_PAISE = 1_000_000_000_000;

const accountRow = row => row && ({ id: row.id, name: row.name, balancePaise: row.balance_paise, createdAt: row.created_at });
const balanceRow = row => row && ({ id: row.id, balancePaise: row.balance_paise });
const now = () => new Date().toISOString();

export function parseAmount(value) {
  if (!Number.isSafeInteger(value) || value <= 0 || value > MAX_AMOUNT_PAISE) {
    fail(400, 'INVALID_AMOUNT', `amountPaise must be a positive safe integer no greater than ${MAX_AMOUNT_PAISE}`);
  }
  return value;
}

export function parseId(value, label = 'account id') {
  if (typeof value !== 'string' || value.trim() === '' || value.length > 200) fail(400, 'INVALID_ACCOUNT_ID', `${label} must be a non-empty string`);
  return value;
}

export function parseIdempotencyKey(headerKey, bodyKey) {
  if (bodyKey !== undefined && (typeof bodyKey !== 'string' || bodyKey.trim() === '' || bodyKey.length > 200)) {
    fail(400, 'INVALID_IDEMPOTENCY_KEY', 'idempotency key must be a non-empty string of at most 200 characters');
  }
  if (headerKey !== undefined && (typeof headerKey !== 'string' || headerKey.trim() === '' || headerKey.length > 200)) {
    fail(400, 'INVALID_IDEMPOTENCY_KEY', 'Idempotency-Key must be a non-empty string of at most 200 characters');
  }
  if (headerKey && bodyKey && headerKey !== bodyKey) fail(400, 'IDEMPOTENCY_KEY_MISMATCH', 'Header and body idempotency keys must match');
  return headerKey || bodyKey || null;
}

function requestHash(payload) {
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

function transaction(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch {}
    throw error;
  }
}

function beginIdempotent(db, scope, key, payload) {
  if (!key) return null;
  const fingerprint = requestHash(payload);
  const existing = db.prepare('SELECT request_hash, response_status, response_body FROM idempotency_keys WHERE scope = ? AND key = ?').get(scope, key);
  if (existing) {
    if (existing.request_hash !== fingerprint) fail(409, 'IDEMPOTENCY_CONFLICT', 'This key was already used for a different request');
    const body = JSON.parse(existing.response_body);
    body.replayed = true;
    return { status: 200, body };
  }
  return { scope, key, fingerprint };
}

function saveIdempotency(db, keyState, status, body) {
  if (!keyState?.scope) return;
  db.prepare('INSERT INTO idempotency_keys(scope, key, request_hash, response_status, response_body, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(keyState.scope, keyState.key, keyState.fingerprint, status, JSON.stringify(body), now());
}

export function createWallet(db) {
  return {
    createAccount(input) {
      if (!input || typeof input !== 'object' || Array.isArray(input)) fail(400, 'INVALID_BODY', 'Body must be a JSON object');
      if (typeof input.name !== 'string' || !input.name.trim() || input.name.trim().length > 100) fail(400, 'INVALID_NAME', 'name must be a non-empty string of at most 100 characters');
      const row = { id: randomUUID(), name: input.name.trim(), balance_paise: 0, created_at: now() };
      db.prepare('INSERT INTO accounts(id, name, balance_paise, created_at) VALUES (?, ?, ?, ?)').run(row.id, row.name, 0, row.created_at);
      return accountRow(row);
    },

    getAccount(id) {
      parseId(id);
      const row = db.prepare('SELECT id, name, balance_paise, created_at FROM accounts WHERE id = ?').get(id);
      if (!row) fail(404, 'ACCOUNT_NOT_FOUND', 'Account not found');
      return accountRow(row);
    },

    deposit(id, input, key) {
      parseId(id);
      if (!input || typeof input !== 'object' || Array.isArray(input)) fail(400, 'INVALID_BODY', 'Body must be a JSON object');
      const amount = parseAmount(input.amountPaise);
      return transaction(db, () => {
        const keyState = beginIdempotent(db, 'deposit', key, { accountId: id, amountPaise: amount });
        if (keyState?.status) return keyState;
        const account = db.prepare('SELECT id, balance_paise FROM accounts WHERE id = ?').get(id);
        if (!account) fail(404, 'ACCOUNT_NOT_FOUND', 'Account not found');
        if (account.balance_paise + amount > MAX_AMOUNT_PAISE) fail(422, 'BALANCE_LIMIT_EXCEEDED', 'Deposit would exceed the maximum balance');
        const createdAt = now();
        db.prepare('UPDATE accounts SET balance_paise = balance_paise + ? WHERE id = ? AND balance_paise <= ?').run(amount, id, MAX_AMOUNT_PAISE - amount);
        const deposit = { id: randomUUID(), accountId: id, amountPaise: amount, createdAt };
        db.prepare('INSERT INTO deposits(id, account_id, amount_paise, created_at) VALUES (?, ?, ?, ?)').run(deposit.id, id, amount, createdAt);
        const body = { deposit, account: { id, balancePaise: account.balance_paise + amount }, replayed: false };
        saveIdempotency(db, keyState, 201, body);
        return { status: 201, body };
      });
    },

    transfer(input, key) {
      if (!input || typeof input !== 'object' || Array.isArray(input)) fail(400, 'INVALID_BODY', 'Body must be a JSON object');
      const fromId = parseId(input.fromAccountId, 'fromAccountId');
      const toId = parseId(input.toAccountId, 'toAccountId');
      const amount = parseAmount(input.amountPaise);
      if (fromId === toId) fail(400, 'SAME_ACCOUNT', 'A transfer must use two different accounts');
      return transaction(db, () => {
        const keyState = beginIdempotent(db, 'transfer', key, { fromAccountId: fromId, toAccountId: toId, amountPaise: amount });
        if (keyState?.status) return keyState;
        const from = db.prepare('SELECT id, balance_paise FROM accounts WHERE id = ?').get(fromId);
        const to = db.prepare('SELECT id, balance_paise FROM accounts WHERE id = ?').get(toId);
        if (!from || !to) fail(404, 'ACCOUNT_NOT_FOUND', 'Account not found');
        if (to.balance_paise + amount > MAX_AMOUNT_PAISE) fail(422, 'BALANCE_LIMIT_EXCEEDED', 'Transfer would exceed the destination balance limit');
        const debit = db.prepare('UPDATE accounts SET balance_paise = balance_paise - ? WHERE id = ? AND balance_paise >= ?').run(amount, fromId, amount);
        if (Number(debit.changes) !== 1) fail(422, 'INSUFFICIENT_FUNDS', 'Insufficient balance for this transfer');
        db.prepare('UPDATE accounts SET balance_paise = balance_paise + ? WHERE id = ?').run(amount, toId);
        const transfer = { id: randomUUID(), fromAccountId: fromId, toAccountId: toId, amountPaise: amount, createdAt: now() };
        db.prepare('INSERT INTO transfers(id, from_account_id, to_account_id, amount_paise, created_at) VALUES (?, ?, ?, ?, ?)')
          .run(transfer.id, fromId, toId, amount, transfer.createdAt);
        const body = { transfer, from: { id: fromId, balancePaise: from.balance_paise - amount }, to: { id: toId, balancePaise: to.balance_paise + amount }, replayed: false };
        saveIdempotency(db, keyState, 201, body);
        return { status: 201, body };
      });
    },

    transactions(id) {
      parseId(id);
      if (!db.prepare('SELECT 1 FROM accounts WHERE id = ?').get(id)) fail(404, 'ACCOUNT_NOT_FOUND', 'Account not found');
      const deposits = db.prepare('SELECT id, amount_paise, created_at FROM deposits WHERE account_id = ?').all(id)
        .map(row => ({ type: 'deposit', id: row.id, amountPaise: row.amount_paise, createdAt: row.created_at }));
      const transfers = db.prepare('SELECT id, from_account_id, to_account_id, amount_paise, created_at FROM transfers WHERE from_account_id = ? OR to_account_id = ?').all(id, id)
        .map(row => ({ type: 'transfer', id: row.id, fromAccountId: row.from_account_id, toAccountId: row.to_account_id, amountPaise: row.amount_paise, createdAt: row.created_at }));
      return [...deposits, ...transfers].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    }
  };
}
