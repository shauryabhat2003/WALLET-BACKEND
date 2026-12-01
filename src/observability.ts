interface RouteMetric {
  method: string;
  route: string;
  requests: number;
  clientErrors: number;
  serverErrors: number;
  durationMsTotal: number;
}

export class RequestMetrics {
  private readonly startedAt = Date.now();
  private requestsTotal = 0;
  private readonly responseCounts = new Map<number, number>();
  private readonly routes = new Map<string, RouteMetric>();

  record(method: string, route: string, statusCode: number, durationMs: number): void {
    this.requestsTotal += 1;
    this.responseCounts.set(statusCode, (this.responseCounts.get(statusCode) ?? 0) + 1);

    const key = `${method} ${route}`;
    const metric = this.routes.get(key) ?? {
      method,
      route,
      requests: 0,
      clientErrors: 0,
      serverErrors: 0,
      durationMsTotal: 0,
    };
    metric.requests += 1;
    if (statusCode >= 400 && statusCode < 500) metric.clientErrors += 1;
    if (statusCode >= 500) metric.serverErrors += 1;
    metric.durationMsTotal += durationMs;
    this.routes.set(key, metric);
  }

  snapshot(): {
    uptimeSeconds: number;
    requestsTotal: number;
    responsesByStatus: Record<string, number>;
    routes: Array<{
      method: string;
      route: string;
      requests: number;
      clientErrors: number;
      serverErrors: number;
      averageDurationMs: number;
    }>;
  } {
    return {
      uptimeSeconds: Math.floor((Date.now() - this.startedAt) / 1000),
      requestsTotal: this.requestsTotal,
      responsesByStatus: Object.fromEntries(
        [...this.responseCounts.entries()].sort(([left], [right]) => left - right),
      ),
      routes: [...this.routes.values()]
        .sort((left, right) => `${left.method} ${left.route}`.localeCompare(`${right.method} ${right.route}`))
        .map(({ method, route, requests, clientErrors, serverErrors, durationMsTotal }) => ({
          method,
          route,
          requests,
          clientErrors,
          serverErrors,
          averageDurationMs: Math.round((durationMsTotal / requests) * 100) / 100,
        })),
    };
  }
}

export function normalizeRoute(path: string): string {
  if (path === "/" || path === "/health" || path === "/metrics" || path === "/accounts" || path === "/transfers") {
    return path;
  }
  if (/^\/accounts\/[^/]+\/deposits$/.test(path)) return "/accounts/:accountId/deposits";
  if (/^\/accounts\/[^/]+\/balance$/.test(path)) return "/accounts/:accountId/balance";
  return "unmatched";
}

export function logEvent(event: Record<string, unknown>, error = false): void {
  const line = JSON.stringify({ timestamp: new Date().toISOString(), ...event });
  if (error) console.error(line);
  else console.log(line);
}
