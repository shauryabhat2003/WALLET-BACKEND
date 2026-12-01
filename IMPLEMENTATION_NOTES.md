# Implementation notes

## What was built

- TypeScript HTTP API for account creation, deposits, transfers, and balance reads.
- Integer-paise balances with positive safe-integer validation and overdraft refusal.
- Optional transfer idempotency through the `Idempotency-Key` header.
- Tests for a successful transfer, a refused transfer, idempotent retries, invalid requests, and concurrent transfers preserving the total.

## Decisions and limits

- The service uses in-memory storage to keep setup small and runnable with one command. Data does not survive a restart.
- Transfer mutations are synchronous and safe from request interleaving in one Node.js process. A multi-process or durable deployment should move these operations into a database transaction with appropriate account locking.
- Idempotency records also live in memory and are not shared across processes.

## One thing I would change

I would move account balances and idempotency records into SQLite and perform the debit, credit, and idempotency record write in one database transaction. That would preserve balances across restarts and support multiple service processes.
