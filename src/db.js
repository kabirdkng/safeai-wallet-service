import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

export function openDatabase(path = process.env.DB_PATH || './data/wallet.sqlite') {
  const filename = path === ':memory:' ? path : resolve(path);
  if (filename !== ':memory:') mkdirSync(dirname(filename), { recursive: true });
  const db = new DatabaseSync(filename);
  db.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = FULL;
    CREATE TABLE IF NOT EXISTS accounts (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      balance_paise INTEGER NOT NULL DEFAULT 0 CHECK(balance_paise >= 0 AND balance_paise <= 1000000000000),
      created_at TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS deposits (
      id TEXT PRIMARY KEY,
      account_id TEXT NOT NULL REFERENCES accounts(id),
      amount_paise INTEGER NOT NULL CHECK(amount_paise > 0 AND amount_paise <= 1000000000000),
      created_at TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS transfers (
      id TEXT PRIMARY KEY,
      from_account_id TEXT NOT NULL REFERENCES accounts(id),
      to_account_id TEXT NOT NULL REFERENCES accounts(id),
      amount_paise INTEGER NOT NULL CHECK(amount_paise > 0 AND amount_paise <= 1000000000000),
      created_at TEXT NOT NULL,
      CHECK(from_account_id <> to_account_id)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS idempotency_keys (
      scope TEXT NOT NULL,
      key TEXT NOT NULL,
      request_hash TEXT NOT NULL,
      response_status INTEGER NOT NULL,
      response_body TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY(scope, key)
    ) STRICT;
    CREATE INDEX IF NOT EXISTS deposits_by_account ON deposits(account_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS transfers_by_source ON transfers(from_account_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS transfers_by_destination ON transfers(to_account_id, created_at DESC);
  `);
  return db;
}
