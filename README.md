# SafeAI Wallet Service

A small JSON HTTP API for accounts that hold integer paise. Transfers use SQLite transactions and an atomic guarded debit, and the database persists at `./data/wallet.sqlite` by default.

## Run

Requires Node.js 24 or newer. Start the service with one command:

```sh
npm start
```

The server listens on `http://localhost:3000`. Set `PORT` or `DB_PATH` to change the defaults. The database directory is created automatically.

Hosted demo: [safeai-wallet-service.vercel.app](https://safeai-wallet-service.vercel.app/). The API is available under `/api`; for example, [GET /api/health](https://safeai-wallet-service.vercel.app/api/health).

Run the end-to-end suite with:

```sh
npm test
```

## API

All amounts are positive integer paise, capped at 1,000,000,000,000 per operation and account. The service never converts rupees or rounds values.

| Method | Path | Purpose |
|---|---|---|
| `POST` | `/accounts` | Create an account with `{"name":"Asha"}` |
| `GET` | `/accounts/:id` | Read current balance |
| `POST` | `/accounts/:id/deposits` | Deposit `{"amountPaise":50000}` |
| `POST` | `/transfers` | Transfer between account IDs and amount |
| `GET` | `/accounts/:id/transactions` | Read deposits and transfers |
| `GET` | `/health` | Health check |

Example transfer:

```sh
curl -X POST http://localhost:3000/transfers \
  -H 'content-type: application/json' \
  -d '{"fromAccountId":"SOURCE_UUID","toAccountId":"DESTINATION_UUID","amountPaise":12500}'
```

Errors have the shape `{"error":{"code":"...","message":"..."}}`. Insufficient funds return `422`; invalid amounts and self-transfers return `400`; missing accounts return `404`.

## Correctness and design

- SQLite enforces non-negative balances and account balance limits with `CHECK` constraints.
- Transfers run in `BEGIN IMMEDIATE`; the debit is `UPDATE ... WHERE balance_paise >= amount`. A failed debit rolls back the transaction.
- Deposits and transfers accept an optional `Idempotency-Key` header (or `idempotencyKey` in the body). Keys are scoped by operation, persist in SQLite, replay the original response, and conflict if reused for a different request. Failed operations roll back the key.
- WAL, `synchronous=FULL`, foreign keys, and a 5-second busy timeout are enabled. SQLite serializes writers, so this is suited to a small single-host service rather than horizontally scaled writes.
- Request bodies are limited to 64 KiB, account data uses `Cache-Control: no-store`, and unexpected errors do not expose stack traces.

## Tests

The real HTTP tests cover a successful transfer, a refused overdraft with unchanged balances, parallel overspend, idempotency replay and conflict, failed-key reuse, validation, self-transfer, activity, and restart persistence.

For the hosted build, Vercel runs `npm test` before building the small API status page. The page is served over HTTPS and forwards `/api/*` over HTTPS to the API container on the DigitalOcean droplet. The API database remains on the droplet's persistent Docker volume. Vercel runs the tests on each Git push; the backend container is updated with `docker compose up -d --build` on the droplet.

## Scope and next change

Authentication, authorization, KYC, fees, multiple currencies, settlement, and a UI are outside this exercise. Before production use, I would add authenticated ownership checks and a durable append-only ledger with reconciliation.
