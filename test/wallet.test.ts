import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { AddressInfo } from "node:net";
import { createApp } from "../src/app.js";

const app = createApp();
let baseUrl: string;

before(async () => {
  await new Promise<void>((resolve) => app.listen(0, "127.0.0.1", resolve));
  const address = app.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  await new Promise<void>((resolve, reject) => app.close((error) => error ? reject(error) : resolve()));
});

async function createAccount(): Promise<string> {
  const response = await fetch(`${baseUrl}/accounts`, { method: "POST" });
  assert.equal(response.status, 201);
  const body = await response.json() as { id: string; balancePaise: number };
  assert.equal(body.balancePaise, 0);
  return body.id;
}

async function deposit(accountId: string, amountPaise: number): Promise<void> {
  const response = await fetch(`${baseUrl}/accounts/${accountId}/deposits`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ amountPaise }),
  });
  assert.equal(response.status, 200);
}

async function balance(accountId: string): Promise<number> {
  const response = await fetch(`${baseUrl}/accounts/${accountId}/balance`);
  assert.equal(response.status, 200);
  const body = await response.json() as { balancePaise: number };
  return body.balancePaise;
}

test("serves API information and a health response", async () => {
  const root = await fetch(`${baseUrl}/`);
  assert.equal(root.status, 200);
  assert.equal((await root.json() as { service: string }).service, "small-wallet-api");

  const health = await fetch(`${baseUrl}/health`);
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { status: "ok" });
});

test("transfers funds between accounts", async () => {
  const fromAccountId = await createAccount();
  const toAccountId = await createAccount();
  await deposit(fromAccountId, 1_000);

  const response = await fetch(`${baseUrl}/transfers`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ fromAccountId, toAccountId, amountPaise: 350 }),
  });

  assert.equal(response.status, 200);
  assert.equal(await balance(fromAccountId), 650);
  assert.equal(await balance(toAccountId), 350);
});

test("refuses a transfer that would make the source balance negative", async () => {
  const fromAccountId = await createAccount();
  const toAccountId = await createAccount();
  await deposit(fromAccountId, 200);

  const response = await fetch(`${baseUrl}/transfers`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ fromAccountId, toAccountId, amountPaise: 201 }),
  });

  assert.equal(response.status, 409);
  assert.deepEqual(await response.json(), {
    error: { code: "INSUFFICIENT_FUNDS", message: "Insufficient funds." },
  });
  assert.equal(await balance(fromAccountId), 200);
  assert.equal(await balance(toAccountId), 0);
});

test("makes a repeated idempotent transfer effective only once", async () => {
  const fromAccountId = await createAccount();
  const toAccountId = await createAccount();
  await deposit(fromAccountId, 500);
  const request = {
    method: "POST",
    headers: { "content-type": "application/json", "idempotency-key": "transfer-123" },
    body: JSON.stringify({ fromAccountId, toAccountId, amountPaise: 200 }),
  };

  const first = await fetch(`${baseUrl}/transfers`, request);
  const firstBody = await first.json();
  const retry = await fetch(`${baseUrl}/transfers`, request);

  assert.equal(retry.status, 200);
  assert.deepEqual(await retry.json(), firstBody);
  assert.equal(await balance(fromAccountId), 300);
  assert.equal(await balance(toAccountId), 200);
});

test("keeps total money unchanged across simultaneous transfers", async () => {
  const fromAccountId = await createAccount();
  const toAccountId = await createAccount();
  await deposit(fromAccountId, 100);

  const attempts = await Promise.all(Array.from({ length: 5 }, () => fetch(`${baseUrl}/transfers`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ fromAccountId, toAccountId, amountPaise: 30 }),
  })));

  assert.equal(attempts.filter((response) => response.status === 200).length, 3);
  assert.equal(attempts.filter((response) => response.status === 409).length, 2);
  const fromBalance = await balance(fromAccountId);
  const toBalance = await balance(toAccountId);
  assert.equal(fromBalance + toBalance, 100);
  assert.equal(fromBalance, 10);
  assert.equal(toBalance, 90);
});

test("rejects invalid amounts and mismatched idempotency key reuse", async () => {
  const fromAccountId = await createAccount();
  const toAccountId = await createAccount();
  await deposit(fromAccountId, 100);
  const initial = await fetch(`${baseUrl}/transfers`, {
    method: "POST",
    headers: { "content-type": "application/json", "idempotency-key": "reused-key" },
    body: JSON.stringify({ fromAccountId, toAccountId, amountPaise: 10 }),
  });
  assert.equal(initial.status, 200);

  const invalid = await fetch(`${baseUrl}/accounts/${fromAccountId}/deposits`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ amountPaise: 1.5 }),
  });
  assert.equal(invalid.status, 400);

  const mismatch = await fetch(`${baseUrl}/transfers`, {
    method: "POST",
    headers: { "content-type": "application/json", "idempotency-key": "reused-key" },
    body: JSON.stringify({ fromAccountId, toAccountId, amountPaise: 20 }),
  });
  assert.equal(mismatch.status, 409);
});
