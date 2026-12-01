# Small Wallet API

A small TypeScript HTTP API for accounts and transfers. Balances are integer paise; no floating-point currency is used.

## Run it

Requires Node.js 20 or newer.

```sh
npm install
npm run dev
```

The API listens on `http://localhost:3000` by default. Set `PORT` to use another port. To build and run the compiled server, use `npm run build` followed by `npm start`.

Run the test suite with `npm test`.

## Endpoints

| Method | Path | Body / header | Result |
| --- | --- | --- | --- |
| `GET` | `/` | None | Shows API name and route list. |
| `GET` | `/health` | None | Returns `{ "status": "ok" }` for service health checks. |
| `GET` | `/metrics` | None | Returns in-memory request counts, status totals, route totals, and average response time. |
| `POST` | `/accounts` | None | Creates an account with a zero balance. |
| `POST` | `/accounts/:accountId/deposits` | `{ "amountPaise": 500 }` | Adds a positive whole-paise amount. |
| `GET` | `/accounts/:accountId/balance` | None | Reads the current balance. |
| `POST` | `/transfers` | `{ "fromAccountId": "…", "toAccountId": "…", "amountPaise": 125 }` | Transfers funds when the source has enough. |

An optional `Idempotency-Key` header on `POST /transfers` makes a matching retry return the original result without moving funds again. Reusing a key with a different transfer returns `409`.

Errors use `{ "error": { "code": "…", "message": "…" } }`. A transfer with insufficient funds returns `409`; invalid input returns `400`; unknown accounts return `404`.

## Design notes

The storage is an in-memory `Map`, so balances reset when the process restarts. Each transfer validates both accounts and the source balance before updating either balance. The update is synchronous, with no asynchronous work between the debit and credit, so requests handled by this single Node.js process cannot interleave halfway through a transfer. This does not coordinate multiple server processes and is not a substitute for a database transaction in production.

For Render HTTP health checks, configure the health check path as `/health`. This endpoint reports whether the process is responding; it does not prevent a free Render service from spinning down after inactivity. The first request after spin-down can take about a minute, and in-memory balances reset when the service restarts.

Each completed request writes one JSON log line to stdout with a request ID, normalized route, status, and duration. Unexpected errors are written to stderr with the request ID and stack, while clients receive a generic `500` response. The `/metrics` endpoint is unauthenticated and reports process-local counters; counts reset on restart and should not be treated as durable or multi-instance metrics.
