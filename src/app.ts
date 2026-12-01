import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { randomUUID } from "node:crypto";
import { logEvent, normalizeRoute, RequestMetrics } from "./observability.js";
import { WalletError, WalletService } from "./wallet/wallet-service.js";

const MAX_BODY_BYTES = 16 * 1024;

function sendJson(response: ServerResponse, statusCode: number, body: unknown): void {
  response.writeHead(statusCode, { "content-type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(body));
}

async function readJson(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > MAX_BODY_BYTES) {
      throw new WalletError("Request body is too large.", 413, "BODY_TOO_LARGE");
    }
    chunks.push(buffer);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
  } catch {
    throw new WalletError("Request body must be valid JSON.", 400, "INVALID_JSON");
  }
}

function objectBody(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new WalletError("Request body must be a JSON object.", 400, "INVALID_BODY");
  }
  return value as Record<string, unknown>;
}

function stringField(body: Record<string, unknown>, field: string): string {
  const value = body[field];
  if (typeof value !== "string" || value.trim() === "") {
    throw new WalletError(`${field} must be a non-empty string.`, 400, "INVALID_FIELD");
  }
  return value;
}

function amountField(body: Record<string, unknown>): number {
  const value = body.amountPaise;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0) {
    throw new WalletError("amountPaise must be a positive safe integer.", 400, "INVALID_AMOUNT");
  }
  return value;
}

async function handleRequest(
  request: IncomingMessage,
  response: ServerResponse,
  wallet: WalletService,
  metrics: RequestMetrics,
  requestId: string,
): Promise<void> {
  try {
    const method = request.method ?? "GET";
    const url = new URL(request.url ?? "/", "http://localhost");
    const path = url.pathname;

    if (method === "GET" && path === "/") {
      sendJson(response, 200, {
        service: "small-wallet-api",
        status: "ok",
        endpoints: ["POST /accounts", "POST /accounts/:accountId/deposits", "GET /accounts/:accountId/balance", "POST /transfers", "GET /health"],
      });
      return;
    }

    if (method === "GET" && path === "/health") {
      sendJson(response, 200, { status: "ok" });
      return;
    }

    if (method === "GET" && path === "/metrics") {
      sendJson(response, 200, metrics.snapshot());
      return;
    }

    if (method === "POST" && path === "/accounts") {
      sendJson(response, 201, wallet.createAccount());
      return;
    }

    if (method === "POST" && path === "/transfers") {
      const body = objectBody(await readJson(request));
      const keyHeader = request.headers["idempotency-key"];
      if (Array.isArray(keyHeader)) {
        throw new WalletError("Idempotency-Key must be a single value.", 400, "INVALID_IDEMPOTENCY_KEY");
      }
      const key = keyHeader?.trim();
      if (key !== undefined && (key.length === 0 || key.length > 200)) {
        throw new WalletError("Idempotency-Key must be between 1 and 200 characters.", 400, "INVALID_IDEMPOTENCY_KEY");
      }
      const result = wallet.transfer(
        stringField(body, "fromAccountId"),
        stringField(body, "toAccountId"),
        amountField(body),
        key,
      );
      sendJson(response, 200, result);
      return;
    }

    const depositMatch = path.match(/^\/accounts\/([^/]+)\/deposits$/);
    if (method === "POST" && depositMatch?.[1]) {
      const body = objectBody(await readJson(request));
      sendJson(response, 200, wallet.deposit(decodeURIComponent(depositMatch[1]), amountField(body)));
      return;
    }

    const balanceMatch = path.match(/^\/accounts\/([^/]+)\/balance$/);
    if (method === "GET" && balanceMatch?.[1]) {
      sendJson(response, 200, wallet.getBalance(decodeURIComponent(balanceMatch[1])));
      return;
    }

    sendJson(response, 404, { error: { code: "NOT_FOUND", message: "Route not found." } });
  } catch (error) {
    if (error instanceof URIError) {
      sendJson(response, 400, { error: { code: "INVALID_PATH", message: "Path contains invalid encoding." } });
      return;
    }
    if (error instanceof WalletError) {
      sendJson(response, error.statusCode, { error: { code: error.code, message: error.message } });
      return;
    }
    logEvent({
      level: "error",
      event: "request_failed",
      requestId,
      errorName: error instanceof Error ? error.name : "UnknownError",
      errorMessage: error instanceof Error ? error.message : "Unknown error",
      stack: error instanceof Error ? error.stack : undefined,
    }, true);
    sendJson(response, 500, { error: { code: "INTERNAL_ERROR", message: "An unexpected error occurred." } });
  }
}

export function createApp(wallet = new WalletService()): Server {
  const metrics = new RequestMetrics();
  return createServer((request, response) => {
    const requestId = randomUUID();
    const startedAt = performance.now();
    const method = request.method ?? "GET";
    const path = new URL(request.url ?? "/", "http://localhost").pathname;
    const route = normalizeRoute(path);
    response.setHeader("x-request-id", requestId);
    response.once("finish", () => {
      const durationMs = Math.round((performance.now() - startedAt) * 100) / 100;
      metrics.record(method, route, response.statusCode, durationMs);
      logEvent({
        level: "info",
        event: "http_request",
        requestId,
        method,
        route,
        statusCode: response.statusCode,
        durationMs,
      });
    });
    void handleRequest(request, response, wallet, metrics, requestId);
  });
}
